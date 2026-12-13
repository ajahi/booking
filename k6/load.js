// Load test: how many concurrent users can this setup carry?  Run:  k6 run k6/load.js
//
// Traffic mix (each virtual user, VU = one person with the page open):
//   90% BROWSERS  open the page (HTML + JS + CSS), then poll GET /events/1/tiers every ~5 s, like the real UI.
//   10% BUYERS    pick a random free seat, reserve it, then cancel (so seats recycle and the hall never sells out).
// Total users climb in steps (STEPS); every step is measured on its own, so you can see where it breaks.
// A step "passes" when tiers p95 < 500 ms, reserve p95 < 500 ms and fewer than 1% unexpected errors.
//
// 409 on reserve (someone else took the seat) is a normal, expected answer, not an error.
import http from 'k6/http';
import exec from 'k6/execution';
import { sleep } from 'k6';
import { Counter } from 'k6/metrics';

const BASE = __ENV.BASE || 'http://localhost:8080';
const STEPS = (__ENV.STEPS || '100,300,600,1000,2000,3500,5000,8000').split(',').map(Number);
const RAMP = Number(__ENV.RAMP || 15); // seconds to reach each step
const HOLD = Number(__ENV.HOLD || 45); // seconds measured at each step
const STEP_MS = (RAMP + HOLD) * 1000;
const BUYER_SHARE = 0.1;

const edgeServed = new Counter('edge_served');  // seat-map answers served from the edge cache (HIT, STALE or UPDATING)
const edgeTotal = new Counter('edge_total');    // all seat-map answers that carry an X-Cache-Status header
const reserved = new Counter('reserved_ok');
const conflicts = new Counter('seat_conflicts');

const stages = (share) => [
  ...STEPS.flatMap((n) => [{ duration: `${RAMP}s`, target: Math.round(n * share) }, { duration: `${HOLD}s`, target: Math.round(n * share) }]),
  { duration: '20s', target: 0 },
];

// One threshold set per step, so the summary has per-step numbers.
const thresholds = { http_req_failed: [{ threshold: 'rate<0.5', abortOnFail: true, delayAbortEval: '30s' }] }; // safety valve: stop if it has collapsed
STEPS.forEach((_, i) => {
  thresholds[`http_req_duration{name:tiers,step:${i}}`] = ['p(95)<500'];
  thresholds[`http_req_duration{name:reserve,step:${i}}`] = ['p(95)<500'];
  thresholds[`http_req_failed{step:${i}}`] = ['rate<0.01'];
  thresholds[`http_reqs{step:${i}}`] = ['count>=0'];
  thresholds[`http_req_duration{name:asset,step:${i}}`] = ['p(95)<500'];
  thresholds[`edge_served{step:${i}}`] = ['count>=0'];
  thresholds[`edge_total{step:${i}}`] = ['count>=0'];
});

export const options = {
  scenarios: {
    browse: { executor: 'ramping-vus', exec: 'browse', startVUs: 0, stages: stages(1 - BUYER_SHARE), gracefulRampDown: '10s' },
    buy: { executor: 'ramping-vus', exec: 'buy', startVUs: 0, stages: stages(BUYER_SHARE), gracefulRampDown: '20s' },
  },
  thresholds,
  summaryTrendStats: ['avg', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

const step = () => String(Math.min(STEPS.length - 1, Math.floor((Date.now() - exec.scenario.startTime) / STEP_MS)));
const JSON_HEADERS = { 'content-type': 'application/json' };

// GET the seat map and note whether the edge cache answered it.
function getTiers() {
  const st = step();
  const r = http.get(`${BASE}/events/1/tiers`, { tags: { name: 'tiers', step: st } });
  const cs = r.headers['X-Cache-Status'];
  if (cs) {
    edgeTotal.add(1, { step: st });
    if (cs === 'HIT' || cs === 'STALE' || cs === 'UPDATING') edgeServed.add(1, { step: st });
  }
  return r;
}

export function browse() {
  if (__ITER === 0) { // page load
    const page = http.get(`${BASE}/`, { tags: { name: 'page', step: step() } });
    // A first visit also downloads the JS and CSS the page references.
    for (const m of String(page.body).matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)) {
      http.get(`${BASE}${m[1]}`, { tags: { name: 'asset', step: step() } });
    }
    http.get(`${BASE}/events/1`, { tags: { name: 'event', step: step() } });
  }
  getTiers();
  sleep(4 + Math.random() * 2); // the UI polls every 5 s
}

export function buy() {
  const res = getTiers();
  if (res.status !== 200) { sleep(2); return; }
  const free = [];
  for (const t of res.json()) {
    const gone = new Set([...t.takenSeats, ...t.heldSeats]);
    for (let s = 0; s < t.capacity; s++) if (!gone.has(s)) free.push([t.id, s]);
  }
  if (free.length === 0) { sleep(2); return; }
  const [tierId, seat] = free[Math.floor(Math.random() * free.length)];

  sleep(1 + Math.random() * 2); // person thinks, clicks a seat
  const r = http.post(`${BASE}/bookings`, JSON.stringify({
    userId: `k6-${__VU}`, idempotencyKey: `${__VU}-${__ITER}-${Date.now()}`, eventId: 1, items: [{ tierId, seats: [seat] }],
  }), { headers: JSON_HEADERS, tags: { name: 'reserve', step: step() }, responseCallback: http.expectedStatuses(201, 409) });

  if (r.status === 409) { conflicts.add(1); return; }
  if (r.status !== 201) return;
  reserved.add(1);
  sleep(1 + Math.random() * 2); // looks at the payment dialog
  http.post(`${BASE}/bookings/${r.json('id')}/pay`, JSON.stringify({ succeed: false }),
    { headers: JSON_HEADERS, tags: { name: 'cancel', step: step() } }); // cancel: releases the seat
}

export function handleSummary(data) {
  const m = (k) => data.metrics[k]?.values;
  const rows = STEPS.map((users, i) => {
    const tiers = m(`http_req_duration{name:tiers,step:${i}}`), res = m(`http_req_duration{name:reserve,step:${i}}`);
    const fail = m(`http_req_failed{step:${i}}`)?.rate ?? 0, reqs = m(`http_reqs{step:${i}}`)?.count ?? 0;
    const asset = m(`http_req_duration{name:asset,step:${i}}`);
    const served = m(`edge_served{step:${i}}`)?.count ?? 0, total = m(`edge_total{step:${i}}`)?.count ?? 0;
    const ok = !!tiers && tiers['p(95)'] < 500 && (!res || res['p(95)'] < 500) && (!asset || asset['p(95)'] < 500) && fail < 0.01;
    return { step: i, users, reqPerSec: +(reqs / (RAMP + HOLD)).toFixed(0), tiersP95: tiers?.['p(95)'], tiersP99: tiers?.['p(99)'],
             reserveP95: res?.['p(95)'], assetP95: asset?.['p(95)'], cachePct: total ? Math.round((served / total) * 100) : null,
             failPct: +(fail * 100).toFixed(2), ok };
  });
  const f = (v) => (v === undefined ? '    -' : v.toFixed(0).padStart(5));
  const lines = ['', 'users  req/s  tiers p95  tiers p99  reserve p95  asset p95  edge-cache%  failed%  verdict',
    ...rows.map((r) => `${String(r.users).padStart(5)} ${String(r.reqPerSec).padStart(6)}  ${f(r.tiersP95)} ms  ${f(r.tiersP99)} ms   ${f(r.reserveP95)} ms  ${f(r.assetP95)} ms   ${(r.cachePct === null ? '-' : r.cachePct + '%').padStart(9)}   ${String(r.failPct).padStart(5)}   ${r.ok ? 'PASS' : 'FAIL'}`)];
  const best = [...rows].reverse().find((r) => r.ok);
  lines.push('', best ? `Highest passing step: ${best.users} concurrent users` : 'No step passed.',
    `Reservations made: ${m('reserved_ok')?.count ?? 0}, seat conflicts (409): ${m('seat_conflicts')?.count ?? 0}`, '');
  return { stdout: lines.join('\n'), 'k6/results/summary.json': JSON.stringify({ rows, best: best?.users ?? null }, null, 2) };
}
