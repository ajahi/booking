import { Router } from 'express';
import type pg from 'pg';
import PDFDocument from 'pdfkit';
import { pool } from '../db.ts';
import { seatLabel } from '../layout.ts';
import { invalidateTiers } from './events.ts';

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
      const priced: [number, number[], number, string[]][] = [];
      for (const [tierId, seats] of lines) {
        const q = seats.length;
        // RACE-CONDITION GUARD. Check and decrement are ONE atomic statement. Postgres row-locks the
        // tier; a concurrent buyer waits for our commit, then re-evaluates `remaining >= q` against
        // the new value. Exactly one of two buyers for the last ticket matches. Works across any
        // number of app instances because the lock lives in the database, not in Node memory.
        const r = await c.query(
          `UPDATE tiers SET remaining = remaining - $1
            WHERE id = $2 AND event_id = $3 AND remaining >= $1 RETURNING price_cents, capacity, first_row AS "firstRow", row_sizes AS "rowSizes"`,
          [q, tierId, eventId]);
        if (r.rowCount === 0) throw new HttpError(409, `tier ${tierId} not found for event or not enough tickets`);
        const { price_cents: price, capacity, firstRow, rowSizes } = r.rows[0];
        if (seats.some((s) => s >= capacity)) throw new HttpError(400, `tier ${tierId} has no such seat`);
        total += price * q;
        priced.push([tierId, seats, price, seats.map((s) => seatLabel(firstRow, rowSizes, s))]);
      }
      // A concurrent retry with the same key blocks here on the unique index until the first
      // commits, then DO NOTHING fires. We roll back (returning the stock) and serve the original.
      const b = await c.query(
        `INSERT INTO bookings (user_id, event_id, status, total_cents, idempotency_key, expires_at)
         VALUES ($1, $2, 'PENDING', $3, $4, now() + make_interval(mins => $5))
         ON CONFLICT (user_id, idempotency_key) DO NOTHING RETURNING id`,
        [userId, eventId, total, idempotencyKey, HOLD_MINUTES]);
      if (b.rowCount === 0) throw new HttpError(200, 'duplicate');
      for (const [tierId, seats, price, labels] of priced) {
        await c.query(`INSERT INTO booking_items (booking_id, tier_id, quantity, unit_price_cents) VALUES ($1,$2,$3,$4)`,
          [b.rows[0].id, tierId, seats.length, price]);
        // SEAT-LEVEL GUARD. If another booking already holds any of these seats, the primary key rejects
        // the insert (23505, handled below as 409). A concurrent buyer of the same seat blocks here until
        // the first transaction commits or rolls back, so only one of them can ever own it.
        await c.query(
          `INSERT INTO booking_seats (tier_id, seat_no, booking_id, label)
           SELECT $1, s.seat, $3, s.label FROM unnest($2::int[], $4::text[]) AS s(seat, label)`,
          [tierId, seats, b.rows[0].id, labels]);
      }
      return b.rows[0].id as string;
    });
    invalidateTiers();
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
      `UPDATE bookings SET status = $2, paid_at = CASE WHEN $3::boolean THEN now() END
        WHERE id = $1 AND status = 'PENDING' AND expires_at > now() RETURNING id`,
      [id, succeed ? 'CONFIRMED' : 'FAILED', succeed]);
    if (r.rowCount === 0) return false;
    if (!succeed) await releaseStock(c, [id]);
    return true;
  });
  if (!ok) return res.status(409).json({ error: 'booking is not pending (already paid, failed or expired)' });
  invalidateTiers();
  res.json(await findBooking(pool, 'b.id = $1', [id]));
});

bookingsRouter.get('/:id', async (req, res) => {
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return res.status(400).json({ error: 'invalid booking id' });
  const b = await findBooking(pool, 'b.id = $1', [req.params.id]);
  b ? res.json(b) : res.status(404).json({ error: 'not found' });
});

// The ticket data behind both the on-screen ticket and the PDF. Only paid (CONFIRMED) bookings have tickets.
// Anyone holding the booking id can fetch it; ids are random UUIDs. A real app would also check the signed-in user.
async function loadTicket(id: string) {
  const { rows } = await pool.query(
    `SELECT b.id, b.status, b.total_cents AS "totalCents", b.paid_at AS "paidAt",
            e.id AS "eventId", e.name AS "eventName", e.starts_at AS "startsAt",
            t.name AS tier, bi.unit_price_cents AS "priceCents", s.seat_no AS "seatNo", s.label
       FROM bookings b
       JOIN events e ON e.id = b.event_id
       JOIN booking_seats s ON s.booking_id = b.id
       JOIN tiers t ON t.id = s.tier_id
       JOIN booking_items bi ON bi.booking_id = b.id AND bi.tier_id = s.tier_id
      WHERE b.id = $1 ORDER BY t.price_cents DESC, s.seat_no`, [id]);
  if (rows.length === 0) return null;
  const f = rows[0];
  return {
    bookingId: f.id as string, status: f.status as string,
    event: { id: f.eventId as number, name: f.eventName as string, startsAt: f.startsAt as Date },
    tickets: rows.map((r) => ({ tier: r.tier as string, label: r.label as string, seatNo: r.seatNo as number, priceCents: r.priceCents as number })),
    payment: { status: 'PAID', method: 'Simulated payment', totalCents: f.totalCents as number, paidAt: f.paidAt as Date },
  };
}

bookingsRouter.get('/:id/ticket', async (req, res) => {
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return res.status(400).json({ error: 'invalid booking id' });
  const t = await loadTicket(req.params.id);
  if (!t) return res.status(404).json({ error: 'not found' });
  if (t.status !== 'CONFIRMED') return res.status(409).json({ error: 'tickets are issued only after payment' });
  res.json(t);
});

// One page per seat.
bookingsRouter.get('/:id/ticket.pdf', async (req, res) => {
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return res.status(400).json({ error: 'invalid booking id' });
  const t = await loadTicket(req.params.id);
  if (!t) return res.status(404).json({ error: 'not found' });
  if (t.status !== 'CONFIRMED') return res.status(409).json({ error: 'tickets are issued only after payment' });

  const usd = (c: number) => `$${(c / 100).toFixed(2)}`;
  const when = (d: Date) => d.toLocaleString('en-US', { dateStyle: 'full', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC';
  res.setHeader('content-type', 'application/pdf');
  res.setHeader('content-disposition', `attachment; filename="tickets-${t.bookingId.slice(0, 8)}.pdf"`);
  const doc = new PDFDocument({ size: [560, 260], margin: 0, autoFirstPage: false });
  doc.pipe(res);
  t.tickets.forEach((k, i) => {
    doc.addPage();
    doc.rect(0, 0, 560, 50).fill('#1c1b22');
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(20).text(t.event.name, 24, 15, { width: 512 });
    doc.fillColor('#1c1b22');
    const rows: [string, string][] = [
      ['Event ID', String(t.event.id)], ['Date', when(t.event.startsAt)], ['Tier', k.tier],
      ['Ticket price', usd(k.priceCents)], ['Order', t.bookingId.slice(0, 8)],
    ];
    rows.forEach(([label, value], n) => {
      doc.font('Helvetica').fontSize(8).fillColor('#6b6a75').text(label.toUpperCase(), 24, 66 + n * 30);
      doc.font('Helvetica-Bold').fontSize(12).fillColor('#1c1b22').text(value, 24, 77 + n * 30, { width: 330 });
    });
    doc.roundedRect(380, 66, 156, 110, 8).lineWidth(1.5).stroke('#1c1b22');
    doc.font('Helvetica').fontSize(8).fillColor('#6b6a75').text('SEAT', 380, 76, { width: 156, align: 'center' });
    doc.font('Helvetica-Bold').fontSize(54).fillColor('#1c1b22').text(k.label, 380, 92, { width: 156, align: 'center' });
    doc.font('Helvetica').fontSize(10).text(k.tier, 380, 156, { width: 156, align: 'center' });
    doc.rect(0, 222, 560, 38).fill('#f3f2f7');
    doc.fillColor('#1c1b22').font('Helvetica').fontSize(9)
      .text(`Payment: ${t.payment.status} | ${t.payment.method} | order total ${usd(t.payment.totalCents)} | ${when(t.payment.paidAt)}`, 24, 232, { width: 512 })
      .text(`Ticket ${i + 1} of ${t.tickets.length}`, 24, 245, { width: 512 });
  });
  doc.end();
});

async function releaseStock(c: pg.PoolClient, bookingIds: string[]) {
  // LOCK ORDER. Reservation locks tier rows (in id order) and then inserts seats. Releasing must take the same
  // order: tiers first, then seats. Deleting seats first and the tier after is the opposite order, and a reserve
  // and a cancel for the same seat then wait on each other: a deadlock (load test: ~0.05% of reservations).
  await c.query(
    `SELECT id FROM tiers
      WHERE id IN (SELECT tier_id FROM booking_items WHERE booking_id = ANY($1::uuid[]))
      ORDER BY id FOR UPDATE`, [bookingIds]);
  await c.query(`DELETE FROM booking_seats WHERE booking_id = ANY($1::uuid[])`, [bookingIds]); // free the seats
  await c.query(
    `UPDATE tiers t SET remaining = t.remaining + s.q
       FROM (SELECT tier_id, sum(quantity)::int AS q FROM booking_items
              WHERE booking_id = ANY($1::uuid[]) GROUP BY tier_id) s
      WHERE t.id = s.tier_id`, [bookingIds]);
}

// Expiry sweeper: PENDING holds past expires_at become EXPIRED and their stock goes back on sale.
// Safe to run on every instance at once: the status transition is atomic per row.
export async function expireStaleBookings(): Promise<number> {
  const expired = await tx(async (c) => {
    const r = await c.query(
      `UPDATE bookings SET status = 'EXPIRED' WHERE status = 'PENDING' AND expires_at <= now() RETURNING id`);
    if (r.rowCount) await releaseStock(c, r.rows.map((x) => x.id));
    return r.rowCount ?? 0;
  });
  if (expired) invalidateTiers();
  return expired;
}
