// Deadlock regression. Needs the app running: `npm run test:churn`.
// 40 workers repeatedly reserve and cancel the SAME 5 seats, so reserve and cancel keep colliding on tier rows and seat rows.
// Correct behaviour: no 5xx at all (a deadlock surfaces as a 500), and every cancelled seat is free again at the end.
import assert from 'node:assert/strict';

const API = process.env.API ?? 'http://localhost:3000';
const run = Date.now();
const json = { 'content-type': 'application/json' };
const getGa = async () => (await (await fetch(`${API}/events/1/tiers?fresh=${Date.now()}`)).json()).find((t: any) => t.name === 'GA');

const ga = await getGa();
const taken = new Set([...ga.takenSeats, ...ga.heldSeats]);
const hot = Array.from({ length: ga.capacity }, (_, i) => i).filter((i) => !taken.has(i)).slice(0, 5);
assert.equal(hot.length, 5, 'need 5 free GA seats');

let serverErrors = 0, reserved = 0, conflicts = 0;
await Promise.all(Array.from({ length: 40 }, (_, w) => (async () => {
  for (let round = 0; round < 15; round++) {
    const r = await fetch(`${API}/bookings`, { method: 'POST', headers: json, body: JSON.stringify({
      userId: `churn-${w}`, idempotencyKey: `${run}-${w}-${round}`, eventId: 1, items: [{ tierId: ga.id, seats: [hot[(w + round) % hot.length]] }] }) });
    if (r.status >= 500) { serverErrors++; continue; }
    if (r.status === 409) { conflicts++; continue; }
    const p = await fetch(`${API}/bookings/${(await r.json()).id}/pay`, { method: 'POST', headers: json, body: JSON.stringify({ succeed: false }) });
    if (p.status >= 500) serverErrors++; else reserved++;
  }
})()));

const after = await getGa();
console.log({ attempts: 600, reserved, conflicts, serverErrors, gaHeldAfter: after.heldSeats.length });
assert.equal(serverErrors, 0, 'reserve/cancel must never fail with a server error (deadlock)');
assert.equal(after.heldSeats.length, ga.heldSeats.length, 'every cancelled seat must be released');
assert.equal(after.remaining, ga.remaining, 'counter must be back to where it started');
console.log('PASS: no deadlocks, nothing leaked');
