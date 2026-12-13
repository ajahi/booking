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
- The p95 and scale numbers below are design reasoning. I did not load-test them.

---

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
