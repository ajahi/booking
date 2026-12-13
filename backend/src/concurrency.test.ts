// Race-condition proof. Needs the app running with a seeded DB: `npm run test:concurrency`.
// Test 1: 100 users grab the SAME seat at once -> exactly 1 wins, 99 get 409.
// Test 2: 2x as many users as free VIP seats, each aiming at one seat -> every seat sold exactly once.
import assert from 'node:assert/strict';

const API = process.env.API ?? 'http://localhost:3000';
const run = Date.now(); // unique keys per run so reruns don't hit idempotency
const getVip = async () => (await (await fetch(`${API}/events/1/tiers?fresh=${Date.now()}`)).json()).find((t: any) => t.name === 'VIP');

const book = (user: string, tierId: number, seats: number[]) =>
  fetch(`${API}/bookings`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ userId: user, idempotencyKey: `${run}-${user}`, eventId: 1, items: [{ tierId, seats }] }),
  }).then((r) => r.status);

const vip = await getVip();
const taken = new Set([...vip.takenSeats, ...vip.heldSeats]);
const free: number[] = Array.from({ length: vip.capacity }, (_, i) => i).filter((i) => !taken.has(i));
assert.ok(free.length >= 2, 'need at least 2 free VIP seats; reseed or wait for holds to expire');

// Test 1: one contested seat
const seat = free[0];
const one = await Promise.all(Array.from({ length: 100 }, (_, i) => book(`same-${i}`, vip.id, [seat])));
const wins = one.filter((s) => s === 201).length;
console.log({ test: 'same seat', requests: 100, wins, conflicts: one.filter((s) => s === 409).length });
assert.equal(wins, 1, 'exactly one buyer may get the contested seat');

// Test 2: every remaining seat contested twice
const rest = free.slice(1);
const many = await Promise.all(rest.flatMap((s, i) => [book(`a-${i}`, vip.id, [s]), book(`b-${i}`, vip.id, [s])]));
const ok = many.filter((s) => s === 201).length;
console.log({ test: 'all seats x2', seats: rest.length, requests: many.length, ok, conflicts: many.filter((s) => s === 409).length });
assert.equal(ok, rest.length, 'each seat sold exactly once');

const after = await getVip();
assert.equal(after.remaining, 0, 'counter must agree with the seat table');
assert.equal(after.heldSeats.length + after.takenSeats.length, vip.capacity);
console.log('PASS: no double-booking');
