import { Router } from 'express';
import { eq, desc } from 'drizzle-orm';
import { db } from '../db.ts';
import { tiers } from '../schema.ts';

export const eventsRouter = Router();

// GET /events/:id/tiers: availability, i.e. every tier of an event with how many tickets are left.
eventsRouter.get('/:id/tiers', async (req, res) => {
  const eventId = Number(req.params.id);
  if (!Number.isInteger(eventId)) return res.status(400).json({ error: 'invalid event id' });

  const rows = await db.select().from(tiers)
    .where(eq(tiers.eventId, eventId))
    .orderBy(desc(tiers.priceCents));
  res.json(rows);
});
