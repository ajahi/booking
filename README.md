# Concert Ticket Booking

A concert ticket booking app. Pick exact seats on a hall map, hold them for 10 minutes, pay (simulated), and two people can never end up with the same seat.

- **Frontend:** React + TypeScript (Vite), served by nginx
- **Backend:** Node.js + TypeScript (Express), Postgres, Drizzle for the schema and migrations
- **Everything runs in Docker**

## Run it

```bash
docker compose up --build
```

That is the normal three-tier setup: one container each for the database, the API and the UI (nginx). For the scaled-up version used in the load tests, see [Two compose files](#two-compose-files).

| What | URL |
| --- | --- |
| App | http://localhost:8080 |
| API | http://localhost:8080/events and /bookings (through nginx), or directly on http://localhost:3000 |
| Postgres | localhost:5432 (user `postgres`, password `postgres`, db `tickets`) |

The backend container applies the migrations and seeds the demo event by itself. Nothing else to run.

The database lives in a named volume (`pgdata`), so bookings survive `docker compose down` and rebuilds. To start again from a clean, fully available hall, run `docker compose down -v` (the `-v` deletes the volume).

### Two compose files

| File | What it starts | Use it for |
| --- | --- | --- |
| `docker-compose.yml` | db, backend (1 container), frontend (nginx) | normal use and demos |
| `docker-compose-scale.yml` | db, a one-shot `migrate`, backend (`BACKEND_REPLICAS`, default 3), frontend (nginx) | the k6 load tests |

```bash
docker compose -f docker-compose-scale.yml up -d --build
BACKEND_REPLICAS=2 EDGE_CACHE_OFF=1 docker compose -f docker-compose-scale.yml up -d --build   # 2 API containers, edge cache off
```

Both use the same ports and the same database volume, so run only one at a time (`docker compose down --remove-orphans` before switching). The scale file also takes `WEB_CONCURRENCY` (Node processes per container, default 1) and `PG_POOL_MAX` (database connections per process, default 25). Keep replicas x WEB_CONCURRENCY x PG_POOL_MAX under Postgres's limit of 100. In the scale file the API containers have no host port, because several cannot share one.

**Concurrency test** (the proof that double-booking can't happen):

```bash
cd backend
npm ci
API=http://localhost:8080 npm run test:concurrency
```

It needs the app running and at least two free VIP seats. It sells out VIP and leaves those seats held, so reset with `docker compose down -v && docker compose up --build` before demoing again.

A second test guards against deadlocks between reserving and cancelling:

```bash
API=http://localhost:8080 npm run test:churn   # 40 workers reserve and cancel the same 5 GA seats; expects zero server errors
```

**Local development without rebuilding images:** run `docker compose up -d db`, then `npm run db:migrate && npm run db:seed && npm run dev` in `backend/`, and `npm run dev` in `frontend/` (http://localhost:5173, proxies the API).

---

## Frontend: how a buyer uses it

The page is a concert hall seen from above. The **stage is at the top**. **VIP is the front rows, then Front Row, then GA at the back.** Rows widen as they go back and have an aisle down the middle. The tier is shown only by the shape of the seat icon (armchair, office chair, chair). Hover any seat to see its tier, **position** (row letter and seat number, like `C7`), price and availability.

### What the colours mean

| Colour | Meaning |
| --- | --- |
| **Green** | Available. You can pick it. |
| **Yellow** | Held. Someone has reserved it and has 10 minutes to pay. Your own picked seats are yellow too. |
| **Red** | Taken. Already bought. |

If a yellow seat is not paid for within 10 minutes it turns green again for everyone.

### The flow

1. **Pick seats.** Click green seats. Each click is one ticket, and you can click a yellow seat of yours to drop it. The "Your order" panel on the right shows what you picked and the total in USD.
2. **Reserve.** Click **Reserve seats**. The seats are now held for you for **10 minutes**. Everyone else sees them as yellow. A payment dialog opens with a countdown.
3. **Pay or cancel.** In the dialog:
   - **Pay now:** payment is simulated and always succeeds. You get the success dialog and your seats turn **red** for everyone.
   - **Cancel:** you get the cancelled dialog and the seats go back to **green** immediately.
   - **Do nothing:** after 10 minutes the hold expires, you get the expired dialog, and the seats go back to green.
4. **Tickets.** After a successful payment the dialog shows one ticket per seat: event ID and name, date, tier, **seat position** (like `C7`), ticket price, order number, and the payment (status, method, order total, time). **Print** prints just the tickets. **Download PDF** gives a PDF with one page per seat.
5. The hall refreshes every 5 seconds, so you see other people's reservations and purchases without reloading. If someone takes a seat you had picked, it drops out of your selection.

Payment is simulated. There is no real provider and no login. Each browser gets a random mock user id.

### Frontend code layout

```
frontend/src/
  App.tsx                 state and wiring only
  types.ts, api.ts        shared types, fetch helper, USD formatting
  components/
    Hall.tsx              stage, tiers, legend
    TierBlock.tsx         rows, curve, seat states, tooltips
    OrderPanel.tsx        right-hand "Your order" and Reserve button
    OrderLines.tsx        "2 x VIP  $200.00" rows
    seats/                Seat (shared button), VipSeat, FrontRowSeat, GaSeat
    modals/               Modal (shared), PaymentModal, SuccessModal (shows tickets), FailureModal
    TicketCard.tsx        one printable ticket
```

To use your own seat icons, put the files in `frontend/public/icons/` and set `ICON_FILE` at the top of `VipSeat.tsx`, `FrontRowSeat.tsx` or `GaSeat.tsx`. Single-colour SVG or PNG files work best because the state colour is applied on top.

---

## Backend: the flow and the data model

### How the data fits together

```
events 1 ──< tiers 1 ──< seats (numbered 0..capacity-1 inside each tier)
events 1 ──< bookings 1 ──< booking_items >── 1 tiers
                       1 ──< booking_seats >── (tier, seat number)
```

- An **event** has many **tiers**: VIP ($100, 48 seats), Front Row ($50, 92 seats) and GA ($10, 198 seats).
- A tier is a set of numbered **seats**. A seat exists in the database only while a booking holds it, as a row in `booking_seats`. A seat with no row is free.
- A **booking** is one order by one user. It has many **booking items** (one line per tier, with quantity and the price at purchase time) and the exact seats in `booking_seats`.
- **Seat position.** `tiers.row_sizes` lists how many seats are in each row (VIP `{14,16,18}`, and so on) and `tiers.first_row` places the tier in the hall. Rows are lettered A to M from the stage back, seats are numbered from 1, so VIP seat number 7 is `A8` and the first GA seat is `H1`. The label is copied into `booking_seats.label` when the seat is booked, so a printed ticket never changes if the layout changes later. The frontend draws the hall from the same `row_sizes`, so the layout lives in one place.
- `bookings.paid_at` records when the (simulated) payment succeeded, and appears on the ticket.
- Money is stored as integer cents. All prices are USD.

### Booking states

A booking is always in exactly one state:

| State | Meaning | Seats |
| --- | --- | --- |
| `PENDING` | **Reserved.** Created by `POST /bookings`. Valid for 10 minutes (`expires_at`). | Held, shown yellow |
| `CONFIRMED` | Paid. Final. | Taken, shown red |
| `FAILED` | Cancelled or the payment failed. Final. | Released, green |
| `EXPIRED` | Not paid within 10 minutes. Final. | Released, green |

The only allowed moves are `PENDING` to `CONFIRMED`, `FAILED` or `EXPIRED`. Every move out of `PENDING` is a single `UPDATE ... WHERE status = 'PENDING'`, so a booking can leave that state only once, even if pay, cancel and the expiry sweeper all race.

### The user flow, step by step

1. **See availability.** `GET /events/1/tiers` returns each tier with its price, capacity, how many are left, and the exact `takenSeats` (confirmed) and `heldSeats` (reserved, not expired).
2. **Reserve.** `POST /bookings` with the user, an idempotency key and the chosen seats. In one transaction the server:
   - reads each tier's price and capacity (no lock),
   - inserts the booking as `PENDING` with `expires_at = now + 10 minutes`,
   - inserts the booking items and the seats.
   If any seat is already held or sold, the whole transaction rolls back and the API answers 409.
3. **Pay.** `POST /bookings/:id/pay`. Success moves the booking to `CONFIRMED`. Failure or cancel moves it to `FAILED` and releases the seats. If the hold has already expired it answers 409.
4. **Expire.** A sweeper runs every 10 seconds on every API instance. It moves overdue `PENDING` bookings to `EXPIRED` and releases their seats.

### API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/events/:id` | The event (name, start time) |
| GET | `/events/:id/tiers` | Tiers with availability and exact held and taken seats |
| POST | `/bookings` | Reserve seats. Body: `userId`, `idempotencyKey`, `eventId`, `items: [{ tierId, seats: [n, ...] }]`. 201 created, 200 for a repeated key, 409 if a seat is gone, 400 for bad input |
| POST | `/bookings/:id/pay` | Body `{ "succeed": true or false }`. Simulated payment |
| GET | `/bookings/:id` | One booking with its items |
| GET | `/bookings/:id/ticket` | Ticket data (event, seats with position and tier, payment). 409 until the booking is paid |
| GET | `/bookings/:id/ticket.pdf` | The same as a PDF, one page per seat |

### How double-booking is prevented

This is the core of the exercise. The code comments in `backend/src/routes/bookings.ts` mark each guard.

1. **A unique seat key.** `booking_seats` has `PRIMARY KEY (tier_id, seat_no)`. If two buyers try the same seat at the same moment, Postgres lets exactly one insert through. The other waits for the first transaction to finish, then fails with a unique violation, which the API turns into a 409. This works across any number of API instances because the lock lives in the database, not in Node memory. (An in-process lock or an algorithm like Dekker's only works inside one process, so it breaks as soon as there are two instances.)
2. **Capacity check.** A seat number must be below the tier's capacity, so seats can't exist beyond what the tier has. There is no stock counter any more: "N left" is capacity minus the seats in the seat table, worked out when the seat map is read. An earlier version kept a `remaining` counter and decremented it on every booking, which made every buyer in a tier queue behind one row (see "Hot tier row test").
3. **One transaction.** Booking, items and seats succeed together or not at all.
4. **Idempotency.** `UNIQUE (user_id, idempotency_key)`. A retry or a double click returns the original booking instead of creating a second one. A concurrent duplicate is caught by the unique index.
5. **No deadlocks.** Seats are always inserted in sorted order, and no tier row is locked, so two multi-seat bookings can't wait on each other forever. Releasing a booking only deletes its seats.
6. **Payment never holds a lock.** The reservation transaction ends before payment starts. The seat stays protected by its `PENDING` row, not by an open transaction, so a slow payment can't block anyone.

`npm run test:concurrency` checks this against the real database: 100 buyers on the same seat produce exactly one winner, and every VIP seat contested by two buyers is sold exactly once, with the derived "N left" matching the seat table.

---

## Trade-offs and decisions

- **Postgres as the single source of truth.** Correctness comes from constraints and transactions, so there is no extra lock service to run. The cost is that writes for one event go through one primary.
- **Reserve then pay (`PENDING` with a 10-minute hold).** Taking payment inside the transaction would hold row locks during a slow external call and wreck latency. A hold also gives the buyer time to pay. The cost is an expiry sweeper and seats that can be briefly locked by someone who walks away.
- **One guard, no counter.** The seat primary key is the only thing that stops a seat being sold twice, plus a capacity check. I first had a second guard, a `remaining` counter per tier, but the load test showed it made all buyers in a tier wait for one row (about 15 times slower in a database-only test), so I removed it. "N left" is computed from the seat table, and the 1-second cache keeps that cheap.
- **Raw SQL on the booking path, Drizzle for the schema.** The booking transaction reads more clearly as SQL than as query-builder calls. Drizzle still owns the schema and migrations.
- **GA is modelled as numbered seats (198).** That keeps one model for all tiers and lets the map show real seats. A real GA tier with thousands of unnumbered tickets would need a counter again, split into buckets so it does not become a hot row.
- **Polling every 5 seconds** instead of websockets. Simple and robust. Server-sent events would make the hall update instantly if this mattered.
- **Mock users, simulated payment, no auth,** as the brief allows.
- **Tickets are fetched by order id.** The order id is a random UUID, so it works as a secret link, which is enough for mock users. A real app would also check the signed-in owner. The PDF is generated on the server with `pdfkit`, so the printed and downloaded tickets come from the same data. There is no QR or barcode.
- **Prices and currency.** Everything is USD, stored as integer cents, with a price snapshot on each booking line so later price changes never rewrite history.

### Known limits

- A seat released by expiry can take up to about 10 seconds to turn green because the sweeper runs on a timer.
- Only the concurrency behaviour has automated tests. There are no UI or API unit tests.
- The scale section below is design reasoning. The load test in the next section measured this one local setup only, not a production server or multiple regions.

---

## Load testing (k6)

The script is `k6/load.js`. It measures how many concurrent users this setup carries before the 500 ms p95 target or the error budget breaks.

```bash
docker compose -f docker-compose-scale.yml up -d --build   # the app must be running (the normal file works too)
k6 run k6/load.js                  # about 9 minutes, prints a table per step
STEPS=100,500,1000 HOLD=30 k6 run k6/load.js   # a shorter custom ladder
```

The k6 CLI is installed separately (https://k6.io). Results are also written to `k6/results/summary.json` (git-ignored).

### What it simulates

Each virtual user is one person with the page open. Users climb in steps (100, 300, 600, 1,000, 2,000, 3,500, 5,000, 8,000). Each step ramps for 15 seconds, then is measured for 45 seconds on its own.

- **90% browsers:** load the page and the event once, then poll `GET /events/1/tiers` every 4 to 6 seconds, like the real UI.
- **10% buyers:** pick a random free seat, wait a moment, reserve it, wait again, then cancel (so seats recycle and the hall never sells out).
- A `409` on reserve (someone else took the seat) is a normal answer and is not counted as an error.
- A step **passes** when tiers p95 is under 500 ms, reserve p95 is under 500 ms, and under 1% of requests fail.

### The machine it ran on

Run on 13 December 2026. Everything ran on one laptop, **including k6 itself**, which used about 3 GB of RAM and competed for the same CPU.

| Item | Value |
| --- | --- |
| CPU | Intel Core i7-11800H, 8 cores / 16 threads, 2.3 GHz |
| RAM | 15.8 GB total |
| OS | Windows 11 |
| Docker Desktop | 16 CPUs and 7.6 GB visible to containers |
| Containers | 1 nginx, 1 Node 24 API, 1 Postgres 16 (one of each) |
| API database pool | 10 connections (the node-postgres default) |
| k6 | v2.2.0 |

This is **not** a 32 GB server. A dedicated machine of that size, without the load generator on it, would do better.

### Results: round 1, baseline (nothing tuned)

| Concurrent users | Requests/s | Tiers p95 | Tiers p99 | Reserve p95 | Failed | Result |
| --- | --- | --- | --- | --- | --- | --- |
| 100 | 26 | 4 ms | 5 ms | 7 ms | 0% | pass |
| 300 | 78 | 4 ms | 5 ms | 6 ms | 0% | pass |
| 600 | 155 | 4 ms | 5 ms | 6 ms | 0% | pass |
| **1,000** | **259** | **6 ms** | **9 ms** | **7 ms** | **0%** | **pass** |
| 2,000 | 519 | 14 ms | 52 ms | 13 ms | 9.3% | fail |
| 3,500 | 859 | 308 ms | 1,939 ms | 1,934 ms | 43.8% | fail |
| 5,000 | 1,108 | 1,244 ms | 1,764 ms | n/a | 56.8% | fail |
| 8,000 | 1,435 | 6,914 ms | 8,633 ms | n/a | 60.3% | fail |

**Highest passing step in round 1: 1,000 concurrent users.** (Rounds 2 and 3 below improve on this.) In total about 4,900 seats were reserved and about 2,500 reservations hit `409` (seat taken). At 5,000 and 8,000 users every seat was already held, so the buyers had nothing to reserve and there is no reserve latency to show.

Peak container usage during the run:

| Container | Peak CPU | Peak memory |
| --- | --- | --- |
| nginx (frontend) | about 1,450% (14 cores) | 80 MiB |
| Postgres | about 930% (about 9 cores) | 56 MiB |
| Node API | about 90% (one core) | 357 MiB |

### Round 2: nginx keep-alive

The only change between rounds: nginx now keeps connections to the API open and reuses them (`upstream api { keepalive 256; }` plus `proxy_http_version 1.1` in `frontend/nginx.conf`), and Node's `keepAliveTimeout` is raised above nginx's so nginx never reuses a connection Node already closed (`backend/src/server.ts`). Same script, same ladder, same machine.

| Concurrent users | Round 1 failed | Round 1 tiers p95 | Round 2 failed | Round 2 tiers p95 | Round 2 tiers p99 | Round 2 reserve p95 | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 100 | 0% | 4 ms | 0% | 4 ms | 4 ms | 7 ms | pass |
| 300 | 0% | 4 ms | 0% | 4 ms | 5 ms | 6 ms | pass |
| 600 | 0% | 4 ms | 0.01% | 4 ms | 161 ms | 6 ms | pass |
| 1,000 | 0% | 6 ms | 0% | 4 ms | 6 ms | 5 ms | pass |
| **2,000** | **9.3%** | 14 ms | **0%** | **8 ms** | 396 ms | 6 ms | **pass** (was fail) |
| 3,500 | 43.8% | 308 ms | 0.01% | 1,246 ms | 1,315 ms | 2,325 ms | fail |
| 5,000 | 56.8% | 1,244 ms | 0% | 3,174 ms | 3,520 ms | 8,733 ms | fail |
| 8,000 | 60.3% | 6,914 ms | 0% | 7,779 ms | 7,969 ms | 19,600 ms | fail |

**Highest passing step: 2,000 concurrent users, up from 1,000.** About 10,500 seats were reserved and about 6,100 reservations got `409` (seat taken).

- **The nginx errors are gone.** The error log has zero lines, down from thousands of `Address not available`. nginx peak CPU dropped from about 1,450% to 35%.
- **The failure mode changed.** Before, requests were rejected (errors). Now almost nothing fails, but requests queue and get slow past 2,000 users. So the throughput column is not comparable at the top steps: round 1 "served" more requests per second partly because failed requests return instantly.
- **The database is the next limit.** Postgres peaked at about 960% CPU, which is 10 fully busy connections (the default pool size). The Node API still peaked at about 92% of one core, with 512 MiB of memory.
- **The deadlock count went up:** 9 this time against 2 before, with about twice as many reservations. Both runs are about 0.05% of reservations, so it is the same bug (see below), not a new one.
- **The load generator was also struggling.** At 13:44, during the 3,500-user step, k6 logged a Windows error about running out of socket buffer space on its own side. So the three failing steps are partly limited by the test machine, not only by the app.
- **Correctness held again.** Counters matched the seat table exactly (drift 0).

### Round 3: deadlock fix, bigger database pool, tiers cache

Three changes on top of round 2, applied together (so the gain below is the sum of all three, not split between them):

1. **Deadlock fix.** Cancelling or expiring a booking now locks the tier rows first, in id order, then deletes the seats. That is the same order a reservation uses. Before, release took them in the opposite order, and a reserve and a cancel on the same seat could wait on each other (`releaseStock` in `backend/src/routes/bookings.ts`).
2. **Database pool 10 to 30** connections (`PG_POOL_MAX`, `backend/src/db.ts`).
3. **Tiers cache.** `GET /events/:id/tiers` is computed at most once a second and shared by every concurrent request. It is cleared right after this instance reserves, pays or expires a booking, so a buyer sees their own change immediately (`backend/src/routes/events.ts`). With several API instances another instance can serve data up to 1 second old. That is fine for a seat map, because the booking itself is always decided by the database and never by the cache.

| Concurrent users | Round 1 | Round 2 | Round 3 failed | Round 3 tiers p95 | Round 3 tiers p99 | Round 3 reserve p95 | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1,000 | pass | pass | 0% | 4 ms | 5 ms | 6 ms | pass |
| 2,000 | fail (9.3% errors) | pass | 0% | 6 ms | 12 ms | 6 ms | pass |
| 3,500 | fail (43.8% errors) | fail (slow, 1,246 ms) | 0% | 8 ms | 47 ms | 5 ms | **pass** |
| 5,000 | fail (56.8% errors) | fail (slow, 3,174 ms) | 0% | 55 ms | 664 ms | 170 ms | **pass** |
| 8,000 | fail (60.3% errors) | fail (slow, 7,779 ms) | 0% | 1,482 ms | 2,072 ms | 2,540 ms | fail |

**Highest passing step: 5,000 concurrent users** (round 1: 1,000, round 2: 2,000), at about 1,300 requests per second, with no failed requests at any step. About 17,500 reservations succeeded and about 16,900 got `409` (seat taken).

- **Deadlocks: 0.** The log has none (round 2 had 9). A new test, `npm run test:churn`, runs 40 workers reserving and cancelling the same 5 seats. Before the fix it failed every time with 14 to 36 server errors per run. After the fix it passes with 0.
- **Database load fell** from a peak of about 960% CPU to about 330%, because the cache removed most of the tiers queries.
- **At 8,000 users the limit looked like the single Node process.** It peaked at about 111% CPU, one core full (nginx 99%, Postgres 334%). That was a guess, and **round 4 shows it was wrong**: giving Node four processes did not help.
- **Correctness held** again: counters matched the seat table exactly (drift 0), and nginx logged no errors.

### Round 4: Node cluster (4 worker processes). It made things worse.

Node runs JavaScript on one thread, so I used the built-in `cluster` module: a primary process starts `WEB_CONCURRENCY` workers (4 here) that share port 3000 (`backend/src/server.ts`). Details that clustering needed:

- Each worker has its own database pool, so the pool size is now 80 connections split across the workers (20 each), which stays under Postgres's 100 (`backend/src/db.ts`).
- Each worker has its own tiers cache. A worker that changes seats tells the others to clear theirs, through the primary, so a buyer sees their own change whichever worker answers next. Checked: 0 stale answers out of 20 after a reserve and after a cancel.
- The expiry sweeper runs once, in the primary, and the primary restarts any worker that crashes.
- Correctness tests passed with 4 workers (churn: 0 server errors, concurrency: exactly one winner per contested seat, 0 deadlocks).

The ladder got a 10,000-user step for this round.

| Concurrent users | Round 3 (1 process) tiers p95 | Round 4 (4 workers) tiers p95 | Round 4 reserve p95 | Round 4 failed | Result |
| --- | --- | --- | --- | --- | --- |
| 2,000 | 6 ms | 6 ms | 8 ms | 0% | pass |
| 3,500 | 8 ms | 45 ms | 177 ms | 0% | pass |
| 5,000 | 55 ms (pass) | 282 ms | 1,074 ms | 0% | **fail** |
| 8,000 | 1,482 ms (fail) | 866 ms | 2,482 ms | 0% | fail |
| 10,000 | n/a | 2,608 ms | 5,696 ms | 0.4% | fail |

**Highest passing step: 3,500, down from 5,000 in round 3.** Four processes did not raise the ceiling on this machine, and below 8,000 users the latency was worse.

What the measurements show:

- **Node was not the bottleneck.** The four workers together peaked at only about 220% CPU (about 2 of 16 cores). My round 3 guess that one Node core was the limit was wrong.
- **Postgres worked much harder:** its CPU peaked at about 840% (round 3: about 330%), sustained through the 5,000 to 8,000 steps. More processes means more database connections in use at once (80 instead of 30), more transactions fighting for the same hot rows, and the tiers cache is now split four ways.
- **What I did not establish:** the exact cause. The likely suspects are the hot tier rows, the tiers query (several subqueries per call), and the cache being cleared on every write. Round 4 changed several things at once and I did not isolate them. I also did not re-run the 1-process setup on the 10,000 ladder as a control, so some of the gap could be run-to-run noise.
- **At 10,000 users nginx also ran short of connections.** Its log shows `1024 worker_connections are not enough`, and k6 saw a few "connection refused" errors at the end. `worker_connections` in the nginx config needs raising for that size.
- **Shared machine.** k6, nginx, the API, four workers and Postgres all compete for the same 16 threads, so adding CPU-hungry processes has a cost that a separate-server setup would not have.

Correctness held again (drift 0, no double-booking), with 0 deadlocks and 0 worker crashes.

**Where this leaves clustering:** the code works and was on during this round (`WEB_CONCURRENCY: 4`), but on this machine `WEB_CONCURRENCY: 1` measured better, so the default is now 1 (`WEB_CONCURRENCY=4` turns it on).

### Round 5: edge cache (CDN stand-in), A/B test

A real CDN cannot be tested from one laptop (no edge servers around the world), so nginx plays the edge: it keeps one copy of `GET /events/:id/tiers` for 1 second and serves it to everyone (`frontend/default.conf.template`). The API sends `Cache-Control: public, max-age=1`, so a real CDN would behave the same. Requests with `?fresh=...` skip the cache, and the UI uses that right after a buyer reserves, pays or cancels, so buyers see their own change at once. Plain polls can be up to 1 second old. Bookings and payments are never cached. nginx also got `worker_connections 8192` (the default 1024 ran out at 10,000 users in round 4), and the k6 script now downloads the JS and CSS files too.

Same code, same machine, 1 API process (`WEB_CONCURRENCY=1`), only the cache switched (`EDGE_CACHE_OFF`):

| Users | Cache off: tiers p95 | Cache on: tiers p95 | Cache off: reserve p95 | Cache on: reserve p95 | Result off | Result on |
| --- | --- | --- | --- | --- | --- | --- |
| 1,000 | 111 ms (first-step warm-up) | 1 ms | 11 ms | 5 ms | pass | pass |
| 2,000 | 4 ms | 1 ms | 7 ms | 5 ms | pass | pass |
| 3,500 | 7 ms | 1 ms | 7 ms | 5 ms | pass | pass |
| 5,000 | 11 ms | 1 ms | 15 ms | 5 ms | pass | pass |
| 8,000 | 268 ms (p99 452) | 2 ms (p99 102) | 742 ms | 174 ms | **fail** | **pass** |

**Highest passing step: 8,000 with the edge cache, 5,000 without.** The cache hit rate was 100% on every step, and no request failed in either run.

Caveats:

- The ladder stopped at 8,000. With the cache on, nothing failed, so the real ceiling is higher and was not found.
- The "off" run here (5,000 passing, 8,000 failing) is much better than round 4's 3,500, because it is one process again plus the larger nginx connection limit. It is also close to round 3's result.
- Reserve latency also improved with the cache on, because the API no longer spends time answering seat-map polls.
- This shows how much load an edge cache removes. It does not show the geographic latency a CDN gives real users.

### Round 6: three API containers behind nginx

`docker compose -f docker-compose-scale.yml up -d --build` starts three API containers (one process each). nginx finds them through the service name `backend` and spreads requests across them. What multiple containers needed:

- Migrate and seed moved into a one-shot `migrate` service, so three containers do not race on the seed.
- The backend no longer publishes a host port (three containers cannot share one). The API is reached through nginx on port 8080.
- 25 database connections per container, so three containers use 75 of Postgres's 100.
- Each container has its own in-process tiers cache, so a `?fresh` request now skips it and reads the database. Otherwise a buyer's refresh could land on a container that had not seen their change. Checked: 0 of 20 stale after a change.
- Correctness with three containers: churn test 0 server errors, concurrency test exactly one winner of 100, 0 deadlocks.
- The database now uses a named volume (`pgdata`). It was added during these runs, so runs 2 and 3 used it and run 1 did not. I do not expect that to matter.

The tests also read the seat map with `?fresh` now. They failed once while reading it through the edge cache (stale by up to 1 second), although the database was correct.

| Setup | 3,500 | 5,000 | 8,000 | 10,000 | Highest pass |
| --- | --- | --- | --- | --- | --- |
| 1 container, cache off | pass (tiers p95 101 ms) | pass (29 ms) | fail (2,820 ms) | fail (1,706 ms) | **5,000** |
| 3 containers, cache off | pass (19 ms) | fail (reserve p95 824 ms) | fail (1,169 ms) | fail (1,836 ms) | **3,500** |
| 3 containers, cache on | pass (3 ms) | pass (tiers 6 ms, reserve 48 ms) | fail (reserve p95 929 ms) | fail (reserve p95 925 ms) | **5,000** |

No request failed, nginx logged no errors, 0 deadlocks, and the seat counts matched the table every time.

**Three containers did not raise the ceiling on this machine.** Peak CPU shows why: each API container stayed under 100% (one core), while Postgres reached 520% and nginx 390% with the cache off. The Node processes were not the bottleneck, the same finding as round 4. More API containers just gave Postgres more connections to serve. With the cache on, the seat-map polls are no longer a problem (tiers p95 stayed under 70 ms even at 8,000), but reserve latency at 8,000 users was worse than round 5 with one container (929 ms against 174 ms). Run-to-run noise is large (the same setup moved by tens of milliseconds between runs), but that gap is too big to be noise alone.

**Caveat:** everything here shares one laptop with 16 threads, including the load generator. Separate machines for the API, the database and k6 could give a different answer. What this does show is that the shared database is the next limit, not the number of Node processes.

### Hot tier row test (database only, `pgbench`)

Every reservation runs `UPDATE tiers SET remaining = remaining - 1 ...` on its tier's row, so all bookings in one tier queue behind that one row until their transaction commits. To measure what that costs, `bench/hotrow/` holds three `pgbench` scripts that run the same reserve and release transactions as `bookings.ts` straight against Postgres, with no Node, nginx or k6 in the way. Each client uses its own seat, so there are no seat conflicts and the only difference is the counter. One "transaction" below is a full reserve plus release.

| Variant | 8 clients | 16 | 32 | 48 |
| --- | --- | --- | --- | --- |
| **A** all clients in one tier, with the counter (what the app does now) | 477/s | 414/s | 354/s | **341/s** (141 ms) |
| **B** same, spread over the 3 tiers | 1,382/s | 1,100/s | 1,039/s | 947/s (51 ms) |
| **C** one tier, counter removed | 2,785/s | 4,545/s | 5,306/s | **5,281/s** (9 ms) |

Two runs per cell (at 48 clients: A 324 and 358, B 931 and 963, C 5,195 and 5,366), 15 seconds each, no failed transactions.

- **The hot row is the bottleneck: about 15 times slower** than the same work without the counter (341 against 5,281 per second at 48 clients).
- **Throughput falls as clients are added in A** (477 down to 341). That is the sign of a lock queue: more clients just wait longer. Without the counter it keeps rising.
- **What Postgres waits on** (sampled at 48 clients): in A, 79% of active backends were waiting on row or transaction locks (`Lock:transactionid` 43%, `Lock:tuple` 36%). In C there were almost no lock waits, and the wait was the disk write-ahead log (`WALWrite` 67%), the normal cost of committing. This also explains the low CPU in the earlier rounds: the database was waiting, not working.
- **Spreading across tiers (B) is 2.8 times faster**, which fits the same cause, but a flash sale for one tier cannot be spread.

This test was run on the old design, before the counter was removed. Caveats: it is the database alone on one laptop, with `pgbench` sharing the CPU, and seats never conflict here. Variant C does not show the cost of working out availability without the counter (a `count` over the seat table on read).

Run it yourself (copy the database first, so the app's data is untouched):

```bash
docker exec ticket-booking-db-1 psql -U postgres -c "CREATE DATABASE hotrow"
docker exec ticket-booking-db-1 sh -c "pg_dump -U postgres tickets | psql -q -U postgres hotrow"
docker cp bench/hotrow/hot-with-counter.sql ticket-booking-db-1:/tmp/A.sql
docker exec ticket-booking-db-1 pgbench -n -U postgres -f /tmp/A.sql -c 48 -j 8 -T 15 hotrow
```

### Round 7: the hot tier row removed

The `tiers.remaining` counter is gone (migration `0003`). Reserving reads the tier with no lock, the seat primary key is the only booking guard, releasing just deletes the seats, and "N left" is capacity minus the seats held, computed when the seat map is read. Checked: churn test 0 server errors, concurrency test exactly one winner of 100 and 47 of 47 seats sold once, 0 deadlocks.

Same ladder, same machine, run through `docker-compose-scale.yml`:

| Setup | 3,500 | 5,000 | 8,000 | 10,000 | Highest pass |
| --- | --- | --- | --- | --- | --- |
| 1 container, cache off | pass | fail (tiers p95 310 ms, reserve 804 ms) | fail | fail | 3,500 |
| 1 container, cache on | pass | pass | fail (reserve 1,311 ms) | pass | 10,000 (8,000 failed) |
| **3 containers, cache off** | pass (reserve p95 8 ms) | pass (43 ms) | **pass** (255 ms) | **pass** (426 ms) | **10,000** |
| **3 containers, cache on** | pass (7 ms) | pass (7 ms) | **pass** (123 ms) | **pass** (230 ms) | **10,000** |

Before this change (round 6), 3 containers with the cache off failed at 5,000 and with the cache on failed at 8,000. Now both pass every step up to 10,000, with 0 failed requests, 0 nginx errors, 0 deadlocks.

- **Three containers finally help.** Before, extra API containers only gave the database more connections to queue on one row. With the row gone, adding containers scales. With 3 containers and the cache off, Postgres peaked at about 700% CPU and the three API containers at about 100% each, so the work is spread and nothing is stuck waiting.
- **One container is now limited by Node.** Its API container sat at 100 to 107% CPU (one core). Its results are noisy: with the cache on it failed 8,000 but passed 10,000, so treat single-container results as roughly 3,500 to 5,000 and not as a clean ceiling.
- **The ladder ends at 10,000, and the 3-container runs passed every step.** The real ceiling was not found. Reserve p95 at 10,000 was 230 ms (cache on) and 426 ms (cache off), close to the 500 ms target.
- **Caveats:** one laptop, with k6, nginx, three API containers and Postgres sharing 16 threads. About two thirds of reservations in the high steps were 409 (seat taken), which is realistic for a sale but not a clean throughput number.

### What limited it, round by round

1. **Round 1: nginx ran out of ports.** The log showed `connect() to the API failed (99: Address not available)`. nginx opened a new connection to the API for every request and ran out of ports. Fixed by keep-alive in round 2.
2. **Round 2: the database.** Postgres sat at about 960% CPU (10 fully busy connections), because every tiers request ran several uncached subqueries. Fixed by the cache and the larger pool in round 3.
3. **Round 3: unclear.** I guessed the single Node process. Round 4 disproved that (see below), so what limited round 3 at 8,000 users is not established.

### Correctness under load

Across all three rounds (about 33,000 reservations in total, with heavy contention for the same seats), **no seat was double-booked**. After every run, held seats equalled capacity and the tier counters matched the seat table exactly (drift 0).

### The deadlock the test found (fixed in round 3)

Round 1 logged 2 deadlocks and round 2 logged 9. Reserve and release took their locks in opposite orders, so a reserve and a cancel on the same seat could each wait on the other and Postgres would abort one of them with a server error. It is fixed by taking the tier lock first in both (see round 3), and `npm run test:churn` guards against it coming back.

### Not done yet, and caveats

- **More Node processes did not help on this machine** (round 4 below). Further scaling needs the database side looked at first.
- **One machine, three runs.** The load generator shared the CPU with the app, and at the 3,500-user step in round 2 k6 itself ran low on socket buffer space. Treat 5,000 as a floor and not a ceiling for better hardware, and treat the 8,000 step as partly limited by the test machine.
- **Changes are not isolated.** Round 3 applied three changes at once, so I can't say how much each one added.
- **Smooth ramp.** A real flash sale arrives as a spike, which is harsher than this ladder.
- **Few seats.** With only 338 seats, the high steps mostly measured "seat already taken" responses (about half of all reservations in round 3). That is realistic for a sale, but it is not a clean throughput number.

## Scaling: the plan

**TL;DR: seven load-test rounds on one laptop took the highest passing step from 1,000 to 10,000 concurrent users** (p95 under 500 ms, under 1% failed). Details are in "Load testing (k6)" above.

| Round | What changed | Highest passing step | Lesson |
| --- | --- | --- | --- |
| 1 | Baseline, nothing tuned | 1,000 | nginx ran out of ports (it opened a new connection to the API for every request) |
| 2 | nginx keep-alive to the API | 2,000 | The failures were config, not capacity |
| 3 | Deadlock fix, database pool 10 to 30, 1-second tiers cache | 5,000 | Fixing a real deadlock the test found, and caching the hot read |
| 4 | Node cluster, 4 worker processes | 3,500 (worse) | More Node processes did not help: Postgres was the limit, not Node |
| 5 | nginx edge cache (CDN stand-in) | 8,000 with it, 5,000 without | Caching the seat map removes most of the API's load |
| 6 | 3 API containers behind nginx | 3,500 to 5,000 (no gain) | More containers only queued on the same database row |
| 7 | Hot tier row removed (found with a `pgbench` test: about 15 times slower with it) | **10,000** with 3 containers, cache on or off | With the row gone, adding containers finally scales |

The ladder stopped at 10,000, so the real ceiling is higher. Everything is one laptop that also ran the load generator.

What the load tests showed so far: **3 API containers passed 10,000 concurrent users** on one laptop (the ladder stopped there, so the real ceiling is higher). Everything below is what I would do next. None of it is built or measured yet unless it says so.

| Requirement | Approach | Status |
| --- | --- | --- |
| **99.99% available** (about 52 minutes of downtime a year) | At least 3 API instances across zones behind a load balancer. Postgres with a standby in a second zone and automatic failover. Backups with point-in-time recovery. If the database is down, browsing still works from cache and booking returns a clear 503. Idempotency keys make retries safe. | Described only. Multiple API containers work today. |
| **Global users** (USD only) | Static files on a CDN. Each event's bookings go to one home region (one writer per event keeps seats correct), so a far-away buyer pays one cross-region round trip (about 100 to 250 ms, inside the 500 ms budget). Seat map reads come from the nearest cache. | Described only. |
| **1M daily users, 50,000 concurrent** | Most users only browse, and that is served by the cache or CDN. The 1-second edge cache is built and measured. PgBouncer in front of Postgres. A waiting room for flash sales. The sweeper as one scheduled job. | Edge cache: done. The rest: described only. |
| **Booking p95 under 500 ms** | One short transaction, no network calls inside it, API and database in the same region. | Measured: reserve p95 230 ms at 10,000 users (3 containers, cache on). |

## Further testing

The next three steps, in order. Each one re-runs the same k6 ladder (extended past 10,000) so the numbers compare.

1. **Vertical scaling: make one machine bigger.**
   - Give the API container 1, 2, 4 and 8 CPUs (`cpus` limit in the scale file) and set `WEB_CONCURRENCY` to match. Round 4 tried this and it did not help, but that was before the hot row was removed, so it needs repeating.
   - Give Postgres more CPUs and memory and tune it (`shared_buffers`, `max_connections`).
   - Question answered: how far does one bigger box go before it stops improving?
2. **Horizontal scaling: more machines.**
   - Run 1, 2, 3, 6 and 10 API containers behind nginx, with PgBouncer so the connection count stays under Postgres's limit (3 containers at 25 connections each is already 75 of 100).
   - Put the API, Postgres and nginx on separate machines, and run k6 from several machines. One laptop cannot generate 50,000 users, and it shared its 16 threads with everything else.
   - Question answered: does capacity grow with every container, and what is the next limit (Postgres primary, nginx, or the network)?
3. **Rust rewrite of the API: only if the first two show Node is the limit.**
   - Why consider it: with one container, Node sat at 100% of one CPU core (round 7). A Rust API (axum plus sqlx, same SQL, same schema, same endpoints) would use less CPU per request and get more out of each container.
   - What it would not fix: the single Postgres primary taking all writes. If the database is the limit by then, Rust gains little.
   - How I would test it: keep the migrations and k6 script as they are, run the same tests (`test:concurrency`, `test:churn`) against it, then compare requests per second per container with the Node version.
   - Not measured: I do not know the speedup yet, so I would not claim one before testing.
