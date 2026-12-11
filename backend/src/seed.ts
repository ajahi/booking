// Seed: one concert, three tiers. Safe to re-run (skips if the event exists).
import { db, pool } from './db.ts';
import { events, tiers } from './schema.ts';

const existing = await db.select().from(events).limit(1);
if (existing.length === 0) {
  const [event] = await db.insert(events)
    .values({ name: 'Summer Concert', startsAt: new Date('2027-06-20T19:00:00Z') })
    .returning();

  await db.insert(tiers).values([
    { eventId: event.id, name: 'VIP',       priceCents: 10000, capacity: 100,  remaining: 100 },
    { eventId: event.id, name: 'Front Row', priceCents: 5000,  capacity: 500,  remaining: 500 },
    { eventId: event.id, name: 'GA',        priceCents: 1000,  capacity: 5000, remaining: 5000 },
  ]);
  console.log(`Seeded event ${event.id}`);
} else {
  console.log('Already seeded');
}
await pool.end();
