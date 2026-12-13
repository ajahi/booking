// Data model. Drizzle generates SQL migrations from this file (npm run db:generate).
// Inventory is a counter per tier (not one row per seat): GA has no seats,
// and the brief asks for "1+ quantity per tier". Money is integer cents.
import { sql } from 'drizzle-orm';
import {
  pgTable, pgEnum, serial, integer, text, timestamp, uuid, check, unique, primaryKey,
} from 'drizzle-orm/pg-core';

export const events = pgTable('events', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
});

export const tiers = pgTable('tiers', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id),
  name: text('name').notNull(),
  priceCents: integer('price_cents').notNull(),
  capacity: integer('capacity').notNull(),
  remaining: integer('remaining').notNull(),
  // Hall layout, front to back: seats per row, and the tier's first row in the whole hall. See layout.ts.
  firstRow: integer('first_row').notNull().default(0),
  rowSizes: integer('row_sizes').array().notNull().default(sql`'{}'::int[]`),
}, (t) => [
  unique().on(t.eventId, t.name),
  check('tiers_price_check', sql`${t.priceCents} >= 0`),
  // Backstop against overselling: even a buggy query can never push remaining
  // below 0. The real guard is the conditional UPDATE in the booking code;
  // this makes the database itself refuse if that is ever wrong.
  check('tiers_remaining_check', sql`${t.remaining} >= 0 AND ${t.remaining} <= ${t.capacity}`),
]);

export const bookingStatus = pgEnum('booking_status', ['PENDING', 'CONFIRMED', 'FAILED', 'EXPIRED']);

export const bookings = pgTable('bookings', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: text('user_id').notNull(), // users are mocked; no users table
  eventId: integer('event_id').notNull().references(() => events.id),
  status: bookingStatus('status').notNull(),
  totalCents: integer('total_cents').notNull(),
  idempotencyKey: text('idempotency_key').notNull(),
  // PENDING bookings hold stock only until this time; a sweeper marks them EXPIRED and returns the stock.
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  paidAt: timestamp('paid_at', { withTimezone: true }), // set when the simulated payment succeeds
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  // Idempotency: a retried request (same user, same key) cannot create a second
  // booking; the insert conflicts and we return the existing one.
  // Scoped per user so one user can't replay another user's key.
  unique().on(t.userId, t.idempotencyKey),
]);

// One row per reserved seat. The PRIMARY KEY (tier_id, seat_no) is the double-booking guard at seat level:
// two transactions inserting the same seat cannot both succeed, whatever the timing or instance count.
// Rows are deleted when a booking fails or expires, which frees the seat.
export const bookingSeats = pgTable('booking_seats', {
  tierId: integer('tier_id').notNull().references(() => tiers.id),
  seatNo: integer('seat_no').notNull(),
  // Human-readable position, e.g. "C7". Saved at booking time so a printed ticket never changes if the layout does.
  label: text('label').notNull().default(''),
  bookingId: uuid('booking_id').notNull().references(() => bookings.id, { onDelete: 'cascade' }),
}, (t) => [primaryKey({ columns: [t.tierId, t.seatNo] })]);

export const bookingItems = pgTable('booking_items', {
  bookingId: uuid('booking_id').notNull().references(() => bookings.id, { onDelete: 'cascade' }),
  tierId: integer('tier_id').notNull().references(() => tiers.id),
  quantity: integer('quantity').notNull(),
  // Price snapshot at purchase time, so later price changes don't rewrite history.
  unitPriceCents: integer('unit_price_cents').notNull(),
}, (t) => [
  primaryKey({ columns: [t.bookingId, t.tierId] }),
  check('booking_items_quantity_check', sql`${t.quantity} > 0`),
]);
