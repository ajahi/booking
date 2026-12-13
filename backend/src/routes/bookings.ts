import { Router } from 'express';
import type pg from 'pg';
import { pool } from '../db.ts';

export const bookingsRouter = Router();

const HOLD_MINUTES = 10;

// Raw SQL on purpose: the guard is one atomic conditional UPDATE, which is clearer to read as SQL.
async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

const findBooking = async (c: pg.Pool | pg.PoolClient, where: string, args: unknown[]) => {
  const { rows } = await c.query(
    `SELECT b.id, b.status, b.total_cents AS "totalCents", b.expires_at AS "expiresAt",
            COALESCE(json_agg(json_build_object('tierId', bi.tier_id, 'quantity', bi.quantity,
                     'unitPriceCents', bi.unit_price_cents)) FILTER (WHERE bi.tier_id IS NOT NULL), '[]') AS items
       FROM bookings b LEFT JOIN booking_items bi ON bi.booking_id = b.id
      WHERE ${where} GROUP BY b.id`, args);
  return rows[0];
};

// POST /bookings: reserve tickets (status PENDING, stock held for HOLD_MINUTES).
bookingsRouter.post('/', async (req, res) => {
  const { userId, idempotencyKey, eventId, items } = req.body ?? {};
  if (typeof userId !== 'string' || typeof idempotencyKey !== 'string' || !userId || !idempotencyKey
      || !Number.isInteger(eventId) || !Array.isArray(items) || items.length === 0
      || !items.every((i: any) => Number.isInteger(i?.tierId) && Array.isArray(i.seats) && i.seats.length > 0
                                  && i.seats.every((s: unknown) => Number.isInteger(s) && (s as number) >= 0))) {
    return res.status(400).json({ error: 'need userId, idempotencyKey, eventId, items[{tierId, seats:[seatNo>=0]}]' });
  }

  // Merge duplicate tiers/seats, then sort by tierId and seat number: every transaction takes its locks in
  // the same order, so two multi-tier or multi-seat bookings can never deadlock each other.
  const seatsByTier = new Map<number, Set<number>>();
  for (const i of items) {
    const set = seatsByTier.get(i.tierId) ?? new Set<number>();
    i.seats.forEach((s: number) => set.add(s));
    seatsByTier.set(i.tierId, set);
  }
  const lines = [...seatsByTier].map(([tierId, set]): [number, number[]] => [tierId, [...set].sort((a, b) => a - b)])
    .sort((a, b) => a[0] - b[0]);

  // Retry of an already-processed request: return the original result.
  const prior = await findBooking(pool, 'b.user_id = $1 AND b.idempotency_key = $2', [userId, idempotencyKey]);
  if (prior) return res.status(200).json(prior);

  try {
    const id = await tx(async (c) => {
      let total = 0;
      const priced: [number, number[], number][] = [];
      for (const [tierId, seats] of lines) {
        const q = seats.length;
        // RACE-CONDITION GUARD. Check and decrement are ONE atomic statement. Postgres row-locks the
        // tier; a concurrent buyer waits for our commit, then re-evaluates `remaining >= q` against
        // the new value. Exactly one of two buyers for the last ticket matches. Works across any
        // number of app instances because the lock lives in the database, not in Node memory.
        const r = await c.query(
          `UPDATE tiers SET remaining = remaining - $1
            WHERE id = $2 AND event_id = $3 AND remaining >= $1 RETURNING price_cents, capacity`,
          [q, tierId, eventId]);
        if (r.rowCount === 0) throw new HttpError(409, `tier ${tierId} not found for event or not enough tickets`);
        if (seats.some((s) => s >= r.rows[0].capacity)) throw new HttpError(400, `tier ${tierId} has no such seat`);
        total += r.rows[0].price_cents * q;
        priced.push([tierId, seats, r.rows[0].price_cents]);
      }
      // A concurrent retry with the same key blocks here on the unique index until the first
      // commits, then DO NOTHING fires. We roll back (returning the stock) and serve the original.
      const b = await c.query(
        `INSERT INTO bookings (user_id, event_id, status, total_cents, idempotency_key, expires_at)
         VALUES ($1, $2, 'PENDING', $3, $4, now() + make_interval(mins => $5))
         ON CONFLICT (user_id, idempotency_key) DO NOTHING RETURNING id`,
        [userId, eventId, total, idempotencyKey, HOLD_MINUTES]);
      if (b.rowCount === 0) throw new HttpError(200, 'duplicate');
      for (const [tierId, seats, price] of priced) {
        await c.query(`INSERT INTO booking_items (booking_id, tier_id, quantity, unit_price_cents) VALUES ($1,$2,$3,$4)`,
          [b.rows[0].id, tierId, seats.length, price]);
        // SEAT-LEVEL GUARD. If another booking already holds any of these seats, the primary key rejects
        // the insert (23505, handled below as 409). A concurrent buyer of the same seat blocks here until
        // the first transaction commits or rolls back, so only one of them can ever own it.
        await c.query(`INSERT INTO booking_seats (tier_id, seat_no, booking_id) SELECT $1, unnest($2::int[]), $3`,
          [tierId, seats, b.rows[0].id]);
      }
      return b.rows[0].id as string;
    });
    res.status(201).json(await findBooking(pool, 'b.id = $1', [id]));
  } catch (e) {
    if (e instanceof HttpError && e.status === 200) {
      return res.status(200).json(await findBooking(pool, 'b.user_id = $1 AND b.idempotency_key = $2', [userId, idempotencyKey]));
    }
    if (e instanceof HttpError) return res.status(e.status).json({ error: e.message });
    if ((e as { code?: string }).code === '23505') return res.status(409).json({ error: 'one of those seats was just taken' });
    throw e;
  }
});

// POST /bookings/:id/pay {succeed: boolean}: simulated payment. No real provider.
bookingsRouter.post('/:id/pay', async (req, res) => {
  const id = req.params.id;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'invalid booking id' });
  const succeed = req.body?.succeed !== false;
  const ok = await tx(async (c) => {
    // Only one of {pay, expiry sweeper} can move PENDING to a final state: the WHERE on status
    // makes the transition atomic, so stock is released at most once.
    const r = await c.query(
      `UPDATE bookings SET status = $2 WHERE id = $1 AND status = 'PENDING' AND expires_at > now() RETURNING id`,
      [id, succeed ? 'CONFIRMED' : 'FAILED']);
    if (r.rowCount === 0) return false;
    if (!succeed) await releaseStock(c, [id]);
    return true;
  });
  if (!ok) return res.status(409).json({ error: 'booking is not pending (already paid, failed or expired)' });
  res.json(await findBooking(pool, 'b.id = $1', [id]));
});

bookingsRouter.get('/:id', async (req, res) => {
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return res.status(400).json({ error: 'invalid booking id' });
  const b = await findBooking(pool, 'b.id = $1', [req.params.id]);
  b ? res.json(b) : res.status(404).json({ error: 'not found' });
});

async function releaseStock(c: pg.PoolClient, bookingIds: string[]) {
  await c.query(`DELETE FROM booking_seats WHERE booking_id = ANY($1::uuid[])`, [bookingIds]); // free the seats
  // ponytail: single UPDATE locks tier rows in arbitrary order; add ordered locking if deadlocks show up.
  await c.query(
    `UPDATE tiers t SET remaining = t.remaining + s.q
       FROM (SELECT tier_id, sum(quantity)::int AS q FROM booking_items
              WHERE booking_id = ANY($1::uuid[]) GROUP BY tier_id) s
      WHERE t.id = s.tier_id`, [bookingIds]);
}

// Expiry sweeper: PENDING holds past expires_at become EXPIRED and their stock goes back on sale.
// Safe to run on every instance at once: the status transition is atomic per row.
export async function expireStaleBookings() {
  await tx(async (c) => {
    const r = await c.query(
      `UPDATE bookings SET status = 'EXPIRED' WHERE status = 'PENDING' AND expires_at <= now() RETURNING id`);
    if (r.rowCount) await releaseStock(c, r.rows.map((x) => x.id));
  });
}
