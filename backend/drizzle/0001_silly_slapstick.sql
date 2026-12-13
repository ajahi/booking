CREATE TABLE "booking_seats" (
	"tier_id" integer NOT NULL,
	"seat_no" integer NOT NULL,
	"booking_id" uuid NOT NULL,
	CONSTRAINT "booking_seats_tier_id_seat_no_pk" PRIMARY KEY("tier_id","seat_no")
);
--> statement-breakpoint
ALTER TABLE "booking_seats" ADD CONSTRAINT "booking_seats_tier_id_tiers_id_fk" FOREIGN KEY ("tier_id") REFERENCES "public"."tiers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_seats" ADD CONSTRAINT "booking_seats_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;