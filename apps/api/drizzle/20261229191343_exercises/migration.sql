CREATE TABLE "exercises" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"user_id" text NOT NULL,
	"title" text NOT NULL,
	"link" text,
	"note" text,
	"skill_ids" uuid[] NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exercises_title_check" CHECK (char_length("title") between 1 and 200),
	CONSTRAINT "exercises_link_check" CHECK (char_length("link") between 1 and 2000),
	CONSTRAINT "exercises_note_check" CHECK (char_length("note") between 1 and 2000)
);
--> statement-breakpoint
CREATE INDEX "exercises_user_id_created_at_idx" ON "exercises" ("user_id","created_at");--> statement-breakpoint
ALTER TABLE "exercises" ADD CONSTRAINT "exercises_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;