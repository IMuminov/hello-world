ALTER TABLE "expenses" ADD COLUMN "external_id" text;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "raw_record_id" bigint;--> statement-breakpoint
ALTER TABLE "import_batches" ADD COLUMN "source" text;--> statement-breakpoint
ALTER TABLE "import_batches" ADD COLUMN "headers" jsonb;--> statement-breakpoint
ALTER TABLE "import_batches" ADD COLUMN "detected" jsonb;--> statement-breakpoint
ALTER TABLE "import_batches" ADD COLUMN "stats" jsonb;--> statement-breakpoint
ALTER TABLE "import_batches" ADD COLUMN "warning_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "expenses_org_source_ext_uq" ON "expenses" USING btree ("org_id","source","external_id");