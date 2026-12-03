ALTER TABLE "fact_load" ADD COLUMN "fuel_is_actual" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "fact_load" ADD COLUMN "maintenance_is_actual" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "fact_load_org_truck_idx" ON "fact_load" USING btree ("org_id","truck_id","delivery_date");--> statement-breakpoint
CREATE INDEX "fact_load_org_customer_idx" ON "fact_load" USING btree ("org_id","customer_id","delivery_date");