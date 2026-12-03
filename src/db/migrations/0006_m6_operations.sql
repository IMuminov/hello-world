CREATE TABLE "fact_truck_day" (
	"org_id" uuid NOT NULL,
	"truck_id" uuid NOT NULL,
	"day" date NOT NULL,
	"week_start" date NOT NULL,
	"month_start" date NOT NULL,
	"status" text NOT NULL,
	"has_eld" boolean DEFAULT false NOT NULL,
	"eld_miles" double precision,
	"engine_hours" double precision,
	"idle_hours" double precision,
	"fuel_used_gallons" double precision,
	"load_miles" double precision DEFAULT 0 NOT NULL,
	"loads_delivered" integer DEFAULT 0 NOT NULL,
	"revenue_cents" bigint DEFAULT 0 NOT NULL,
	"driver_id" uuid,
	"dispatcher" text,
	"driving_hours" double precision,
	"on_duty_hours" double precision,
	CONSTRAINT "fact_truck_day_org_id_truck_id_day_pk" PRIMARY KEY("org_id","truck_id","day")
);
--> statement-breakpoint
ALTER TABLE "fact_truck_day" ADD CONSTRAINT "fact_truck_day_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fact_truck_day" ADD CONSTRAINT "fact_truck_day_truck_id_trucks_id_fk" FOREIGN KEY ("truck_id") REFERENCES "public"."trucks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fact_truck_day_org_day_idx" ON "fact_truck_day" USING btree ("org_id","day");