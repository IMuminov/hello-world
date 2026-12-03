ALTER TABLE "unanswered_questions" ADD COLUMN "missing" text;--> statement-breakpoint
ALTER TABLE "unanswered_questions" ADD COLUMN "user_id" text;--> statement-breakpoint
ALTER TABLE "unanswered_questions" ADD COLUMN "conversation_id" uuid;--> statement-breakpoint
ALTER TABLE "unanswered_questions" ADD CONSTRAINT "unanswered_questions_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversations_org_user_idx" ON "conversations" USING btree ("org_id","user_id","updated_at");--> statement-breakpoint
CREATE INDEX "unanswered_org_idx" ON "unanswered_questions" USING btree ("org_id","created_at");