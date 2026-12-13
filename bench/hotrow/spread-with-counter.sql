\set tier 1 + :client_id % 3
\set seat :client_id / 3
\set r random(1,1000000000)
BEGIN;
UPDATE tiers SET remaining = remaining - 1 WHERE id = :tier AND event_id = 1 AND remaining >= 1;
INSERT INTO bookings (id,user_id,event_id,status,total_cents,idempotency_key,expires_at) VALUES (md5(:r::text)::uuid, 'pgb-' || :client_id, 1,'PENDING',1000,'k' || :r, now() + interval '10 minutes');
INSERT INTO booking_items (booking_id,tier_id,quantity,unit_price_cents) VALUES (md5(:r::text)::uuid, :tier, 1, 1000);
INSERT INTO booking_seats (tier_id,seat_no,booking_id,label) VALUES (:tier, :seat, md5(:r::text)::uuid, 'x');
COMMIT;
BEGIN;
SELECT id FROM tiers WHERE id = :tier FOR UPDATE;
DELETE FROM booking_seats WHERE booking_id = md5(:r::text)::uuid;
UPDATE tiers SET remaining = remaining + 1 WHERE id = :tier;
DELETE FROM bookings WHERE id = md5(:r::text)::uuid;
COMMIT;
