ALTER TABLE "fact_load" ADD COLUMN "pickup_dwell_hours" double precision DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "fact_load" ADD COLUMN "pickup_dwell_stops" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "fact_load" ADD COLUMN "delivery_dwell_hours" double precision DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "fact_load" ADD COLUMN "delivery_dwell_stops" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "fact_load" ADD COLUMN "run_days" double precision DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "fact_load" ADD COLUMN "reposition_in_cents" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "fact_load" ADD COLUMN "next_load_id" uuid;--> statement-breakpoint
ALTER TABLE "fact_load" ADD COLUMN "next_empty_miles" double precision DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "fact_load" ADD COLUMN "next_days" double precision DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "fact_load" ADD COLUMN "reposition_out_cents" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "fact_load" ADD COLUMN "next_is_estimated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "fact_load_org_dest_idx" ON "fact_load" USING btree ("org_id","dest_market","delivery_date");