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

// GET /events/:id/tiers: availability, i.e. every tier of an event with how many tickets are left.
eventsRouter.get('/:id/tiers', async (req, res) => {
  const eventId = Number(req.params.id);
  if (!Number.isInteger(eventId)) return res.status(400).json({ error: 'invalid event id' });

  // `held` = tickets sitting in unexpired PENDING bookings (reserved, not yet paid). They are already
  // subtracted from `remaining`; the UI shows them as "on hold" so buyers know they may come back.
  const { rows } = await pool.query(
    `SELECT t.id, t.event_id AS "eventId", t.name, t.price_cents AS "priceCents", t.capacity, t.remaining,
            t.first_row AS "firstRow", t.row_sizes AS "rowSizes",
            COALESCE((SELECT sum(bi.quantity) FROM booking_items bi JOIN bookings b ON b.id = bi.booking_id
                       WHERE bi.tier_id = t.id AND b.status = 'PENDING' AND b.expires_at > now()), 0)::int AS held,
            COALESCE((SELECT array_agg(s.seat_no ORDER BY s.seat_no) FROM booking_seats s JOIN bookings b ON b.id = s.booking_id
                       WHERE s.tier_id = t.id AND b.status = 'CONFIRMED'), '{}') AS "takenSeats",
            COALESCE((SELECT array_agg(s.seat_no ORDER BY s.seat_no) FROM booking_seats s JOIN bookings b ON b.id = s.booking_id
                       WHERE s.tier_id = t.id AND b.status = 'PENDING' AND b.expires_at > now()), '{}') AS "heldSeats"
       FROM tiers t WHERE t.event_id = $1 ORDER BY t.price_cents DESC`, [eventId]);
  // Position label ("C7") for every seat, so the UI can show it on hover without knowing the layout rules.
  res.json(rows.map((t) => ({
    ...t,
    labels: Array.from({ length: t.capacity }, (_, seat) => seatLabel(t.firstRow, t.rowSizes, seat)),
  })));
});
