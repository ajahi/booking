import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { db, pool } from '../db.ts';
import { events } from '../schema.ts';
import { seatLabel } from '../layout.ts';

export const eventsRouter = Router();

// GET /events/:id: the event itself (name, date).
eventsRouter.get('/:id', async (req, res) => {
  const eventId = Number(req.params.id);
  if (!Number.isInteger(eventId)) return res.status(400).json({ error: 'invalid event id' });
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  event ? res.json(event) : res.status(404).json({ error: 'not found' });
});

// Tiers are the hot read: every open page polls them every 5 s, and the query has several subqueries. So the result is
// cached in memory for 1 s and shared by all concurrent requests for the same event (one query, however many callers).
// The cache is cleared right after this instance changes anything (reserve, pay, expiry), so the buyer sees their own
// change at once. With several API instances another instance may serve data up to 1 s old: fine for a seat map, because
// the booking itself is always decided by the database, never by this cache.
const TIERS_TTL_MS = 1000;
const tiersCache = new Map<number, { at: number; data: Promise<unknown[]> }>();
// With several worker processes every worker has its own cache. A change made in one worker is announced to the
// others through the cluster primary (see server.ts), so a buyer who just reserved sees it whichever worker answers next.
export const invalidateTiers = () => {
  tiersCache.clear();
  process.send?.({ type: 'invalidate-tiers' }); // only defined inside a cluster worker
};
process.on('message', (msg) => {
  if ((msg as { type?: string } | null)?.type === 'invalidate-tiers') tiersCache.clear();
});

async function queryTiers(eventId: number) {
  // `held` = tickets sitting in unexpired PENDING bookings (reserved, not yet paid). They are already
  // counted out of `remaining`; the UI shows them as "on hold" so buyers know they may come back.
  // `remaining` is worked out from the seat table (no stored counter, so booking never contends on a tier row).
  const { rows } = await pool.query(
    `SELECT t.id, t.event_id AS "eventId", t.name, t.price_cents AS "priceCents", t.capacity,
            t.capacity - (SELECT count(*) FROM booking_seats s WHERE s.tier_id = t.id)::int AS remaining,
            t.first_row AS "firstRow", t.row_sizes AS "rowSizes",
            COALESCE((SELECT sum(bi.quantity) FROM booking_items bi JOIN bookings b ON b.id = bi.booking_id
                       WHERE bi.tier_id = t.id AND b.status = 'PENDING' AND b.expires_at > now()), 0)::int AS held,
            COALESCE((SELECT array_agg(s.seat_no ORDER BY s.seat_no) FROM booking_seats s JOIN bookings b ON b.id = s.booking_id
                       WHERE s.tier_id = t.id AND b.status = 'CONFIRMED'), '{}') AS "takenSeats",
            COALESCE((SELECT array_agg(s.seat_no ORDER BY s.seat_no) FROM booking_seats s JOIN bookings b ON b.id = s.booking_id
                       WHERE s.tier_id = t.id AND b.status = 'PENDING' AND b.expires_at > now()), '{}') AS "heldSeats"
       FROM tiers t WHERE t.event_id = $1 ORDER BY t.price_cents DESC`, [eventId]);
  // Position label ("C7") for every seat, so the UI can show it on hover without knowing the layout rules.
  return rows.map((t) => ({
    ...t,
    labels: Array.from({ length: t.capacity }, (_, seat) => seatLabel(t.firstRow, t.rowSizes, seat)),
  }));
}

// GET /events/:id/tiers: availability, i.e. every tier of an event with how many tickets are left.
eventsRouter.get('/:id/tiers', async (req, res) => {
  const eventId = Number(req.params.id);
  if (!Number.isInteger(eventId)) return res.status(400).json({ error: 'invalid event id' });

  // `?fresh` is sent by the UI right after the buyer's own change. With several API instances this instance's cache
  // may not know about a change another instance made, so skip it and read the database.
  if ('fresh' in req.query) {
    res.set('Cache-Control', 'no-store');
    return res.json(await queryTiers(eventId));
  }

  let hit = tiersCache.get(eventId);
  if (!hit || Date.now() - hit.at >= TIERS_TTL_MS) {
    if (tiersCache.size > 100) tiersCache.clear(); // ids come from the URL: never let the cache grow without bound
    hit = { at: Date.now(), data: queryTiers(eventId) };
    tiersCache.set(eventId, hit);
  }
  // Tells the edge cache (and any CDN or browser) it may reuse this response for 1 s.
  res.set('Cache-Control', 'public, max-age=1');
  try {
    res.json(await hit.data);
  } catch (e) {
    tiersCache.delete(eventId); // don't cache a failure
    throw e;
  }
});
