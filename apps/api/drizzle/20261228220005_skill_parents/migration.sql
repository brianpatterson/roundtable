ALTER TABLE "skills" ADD COLUMN "parent_id" uuid;--> statement-breakpoint
CREATE INDEX "skills_user_id_idx" ON "skills" ("user_id");