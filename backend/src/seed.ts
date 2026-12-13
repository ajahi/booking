// Seed: one concert, three tiers. Capacities equal the seats drawn in the UI hall (rowSizes add up to capacity). Safe to re-run (skips if the event exists).
import { db, pool } from './db.ts';
import { events, tiers } from './schema.ts';

const existing = await db.select().from(events).limit(1);
if (existing.length === 0) {
  const [event] = await db.insert(events)
    .values({ name: 'Summer Concert', startsAt: new Date('2027-06-20T19:00:00Z') })
    .returning();

  await db.insert(tiers).values([
    { eventId: event.id, name: 'VIP',       priceCents: 10000, capacity: 48,  remaining: 48,  firstRow: 0, rowSizes: [14, 16, 18] },
    { eventId: event.id, name: 'Front Row', priceCents: 5000,  capacity: 92,  remaining: 92,  firstRow: 3, rowSizes: [20, 22, 24, 26] },
    { eventId: event.id, name: 'GA',        priceCents: 1000,  capacity: 198, remaining: 198, firstRow: 7, rowSizes: [28, 30, 32, 34, 36, 38] },
  ]);
  console.log(`Seeded event ${event.id}`);
} else {
  console.log('Already seeded');
}
await pool.end();
