# Concert Ticket Booking

A concert ticket booking app. Pick exact seats on a hall map, hold them for 10 minutes, pay (simulated), and two people can never end up with the same seat.

- **Frontend:** React + TypeScript (Vite), served by nginx
- **Backend:** Node.js + TypeScript (Express), Postgres, Drizzle for the schema and migrations
- **Everything runs in Docker**

## Run it

```bash
docker compose up --build
```

| What | URL |
| --- | --- |
| App | http://localhost:8080 |
| API | http://localhost:3000 |
| Postgres | localhost:5432 (user `postgres`, password `postgres`, db `tickets`) |

The backend container applies the migrations and seeds the demo event by itself. Nothing else to run.

The database has no volume on purpose. `docker compose down` wipes it and the next `up` starts from a clean, fully available hall.

**Concurrency test** (the proof that double-booking can't happen):

```bash
cd backend
npm ci
API=http://localhost:8080 npm run test:concurrency
```

It needs the app running and at least two free VIP seats. It sells out VIP and leaves those seats held, so reset with `docker compose down && docker compose up --build` before demoing again.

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
   - decrements each tier's `remaining` with a conditional update,
   - inserts the booking as `PENDING` with `expires_at = now + 10 minutes`,
   - inserts the booking items and the seats.
   If any seat is already held or sold, the whole transaction rolls back and the API answers 409.
3. **Pay.** `POST /bookings/:id/pay`. Success moves the booking to `CONFIRMED`. Failure or cancel moves it to `FAILED` and releases the seats and the counter. If the hold has already expired it answers 409.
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
2. **An atomic stock counter.** `UPDATE tiers SET remaining = remaining - $q WHERE id = $id AND remaining >= $q` checks and decrements in one statement. Never read-then-write. A `CHECK (remaining >= 0 AND remaining <= capacity)` constraint is the last backstop.
3. **One transaction.** Counter, booking, items and seats succeed together or not at all.
4. **Idempotency.** `UNIQUE (user_id, idempotency_key)`. A retry or a double click returns the original booking instead of creating a second one. A concurrent duplicate is caught by the unique index.
5. **No deadlocks.** Tiers and seats are always locked in sorted order, so two multi-seat bookings can't wait on each other forever.
6. **Payment never holds a lock.** The reservation transaction ends before payment starts. The seat stays protected by its `PENDING` row, not by an open transaction, so a slow payment can't block anyone.

`npm run test:concurrency` checks this against the real database: 100 buyers on the same seat produce exactly one winner, and every VIP seat contested by two buyers is sold exactly once, with the counter matching the seat table.

---

## Trade-offs and decisions

- **Postgres as the single source of truth.** Correctness comes from constraints and transactions, so there is no extra lock service to run. The cost is that writes for one event go through one primary.
- **Reserve then pay (`PENDING` with a 10-minute hold).** Taking payment inside the transaction would hold row locks during a slow external call and wreck latency. A hold also gives the buyer time to pay. The cost is an expiry sweeper and seats that can be briefly locked by someone who walks away.
- **Two guards on purpose.** The seat primary key prevents the same seat being sold twice. The tier counter gives cheap "N left" numbers and a hard cap. They are redundant, so a bug in one can't oversell.
- **Raw SQL on the booking path, Drizzle for the schema.** The guard is one conditional `UPDATE`, which reads more clearly as SQL than as query-builder calls. Drizzle still owns the schema and migrations.
- **GA is modelled as numbered seats (198).** That keeps one model for all tiers and lets the map show real seats. A real GA tier with thousands of unnumbered tickets would use only the counter. The code paths for that are already separate.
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
docker compose up --build          # the app must be running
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
- **At 8,000 users the Node API is probably the limit.** It peaked at about 111% CPU, so its one core was full (nginx peaked at 99%, Postgres at 334%). I did not run a round that proves this. Node is single-threaded, so the next step is several API instances behind nginx.
- **Correctness held** again: counters matched the seat table exactly (drift 0), and nginx logged no errors.

### What limited it, round by round

1. **Round 1: nginx ran out of ports.** The log showed `connect() to the API failed (99: Address not available)`. nginx opened a new connection to the API for every request and ran out of ports. Fixed by keep-alive in round 2.
2. **Round 2: the database.** Postgres sat at about 960% CPU (10 fully busy connections), because every tiers request ran several uncached subqueries. Fixed by the cache and the larger pool in round 3.
3. **Round 3: probably the single Node process** at 8,000 users.

### Correctness under load

Across all three rounds (about 33,000 reservations in total, with heavy contention for the same seats), **no seat was double-booked**. After every run, held seats equalled capacity and the tier counters matched the seat table exactly (drift 0).

### The deadlock the test found (fixed in round 3)

Round 1 logged 2 deadlocks and round 2 logged 9. Reserve and release took their locks in opposite orders, so a reserve and a cancel on the same seat could each wait on the other and Postgres would abort one of them with a server error. It is fixed by taking the tier lock first in both (see round 3), and `npm run test:churn` guards against it coming back.

### Not done yet, and caveats

- **Several API instances** are not run yet. That is the likely next step past 5,000, and it would also need the database pool kept under Postgres's connection limit (`instances x PG_POOL_MAX` must stay under `max_connections`, which is 100 here), or PgBouncer in front.
- **One machine, three runs.** The load generator shared the CPU with the app, and at the 3,500-user step in round 2 k6 itself ran low on socket buffer space. Treat 5,000 as a floor and not a ceiling for better hardware, and treat the 8,000 step as partly limited by the test machine.
- **Changes are not isolated.** Round 3 applied three changes at once, so I can't say how much each one added.
- **Smooth ramp.** A real flash sale arrives as a spike, which is harsher than this ladder.
- **Few seats.** With only 338 seats, the high steps mostly measured "seat already taken" responses (about half of all reservations in round 3). That is realistic for a sale, but it is not a clean throughput number.

## How this would scale (discussion, not implemented)

### Availability target: 99.99% (about 52 minutes of downtime a year)

- **No single point of failure.** Run at least three stateless API instances behind a load balancer, spread across availability zones. Any instance can die. Rolling deploys keep the service up during releases.
- **Database.** Postgres with a synchronous standby in a second zone and automatic failover (a managed service such as RDS Multi-AZ, or Patroni). Continuous backups with point-in-time recovery. Failover takes tens of seconds, and the 10-minute hold and idempotency keys mean clients can simply retry.
- **Degrade, don't fall over.** If the primary is unreachable, browsing keeps working from cache and read replicas. Booking returns a clear 503 with retry. Nothing is half-booked because every booking is one transaction.
- **Multi-region.** Active/passive: a warm standby region with asynchronous replication for regional disasters, accepting a few seconds of possible data loss in that rare case. True multi-region writes aren't worth the complexity for a seat-sale workload.
- **Safe retries everywhere.** Idempotency keys make client, proxy and queue retries harmless.

### Global users

- Serve the static frontend from a CDN so every country gets the page fast.
- Seat correctness needs one writer per event, so bookings go to that event's home region. A buyer far away pays one cross-region round trip (roughly 100 to 250 ms), which fits inside the 500 ms budget. Reads (the hall map) come from the nearest replica or cache.
- Choose each event's home region near most of its buyers. The data model already isolates events, so events can be sharded across regions.
- One currency (USD) avoids exchange-rate issues. Show local-time dates in the browser.

### 1,000,000 daily users, about 50,000 concurrent at peak

- Most of those users browse. Only a small share book. Cache `GET /events/:id/tiers` for 1 to 2 seconds in Redis or at the CDN, so the polling load of 50,000 viewers (about 10,000 requests a second at a 5-second poll) never reaches Postgres. Use server-sent events later to cut polling.
- Put PgBouncer in front of Postgres and size the pool to the database, not to the number of users.
- **The honest bottleneck:** a hot event hammers a few rows. The tier counter row serializes every booking for that tier. Because the seat primary key already guarantees correctness, the counter can be removed or sharded for hot tiers and "N left" derived from the seat table.
- For a flash sale, add a virtual waiting room or a queue in front of `POST /bookings`, with rate limiting per user, so the database sees a steady stream and not a spike.
- Run the sweeper as a single scheduled job (or leader-elected) at that size instead of on every instance.

### Booking request p95 under 500 ms

- The booking path is one short transaction of a few indexed statements, with no network calls inside it (payment happens afterwards). In the same region as the database that is single-digit to tens of milliseconds.
- Keep API and database in the same region, use connection pooling, and keep transactions short. Sorted lock order avoids deadlock retries.
- Cross-region users add one round trip (see above). Measure with a load test (for example k6) and watch p95 per region.
- If the database slows down, shed load early with timeouts and the waiting room instead of letting requests queue up.
