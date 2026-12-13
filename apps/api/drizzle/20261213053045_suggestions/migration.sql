CREATE TYPE "suggestion_outcome" AS ENUM('accepted', 'accepted_all', 'dismissed', 'expired');--> statement-breakpoint
CREATE TABLE "suggestion_records" (
	"id" uuid PRIMARY KEY,
	"user_id" text NOT NULL,
	"kind" "document_kind" NOT NULL,
	"new_claim" boolean NOT NULL,
	"quoted_job" boolean NOT NULL,
	"passage_length" integer NOT NULL,
	"replacement_length" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"outcome" "suggestion_outcome",
	"decided_at" timestamp with time zone,
	CONSTRAINT "suggestion_records_decided_check" CHECK (("outcome" is null) = ("decided_at" is null))
);
--> statement-breakpoint
CREATE TABLE "suggestions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"fork_id" uuid NOT NULL,
	"passage" text NOT NULL,
	"replacement" text NOT NULL,
	"reason" text NOT NULL,
	"job_quote" text,
	"new_claim" boolean NOT NULL,
	"ordinal" smallint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suggestions_ordinal_check" CHECK ("ordinal" >= 0),
	CONSTRAINT "suggestions_passage_check" CHECK (char_length("passage") between 1 and 2000),
	CONSTRAINT "suggestions_replacement_check" CHECK (char_length("replacement") <= 2000),
	CONSTRAINT "suggestions_reason_check" CHECK (char_length("reason") between 1 and 500),
	CONSTRAINT "suggestions_job_quote_check" CHECK (char_length("job_quote") between 1 and 500)
);
--> statement-breakpoint
CREATE INDEX "suggestion_records_user_id_decided_at_idx" ON "suggestion_records" ("user_id","decided_at");--> statement-breakpoint
CREATE INDEX "suggestions_fork_id_idx" ON "suggestions" ("fork_id");--> statement-breakpoint
ALTER TABLE "suggestion_records" ADD CONSTRAINT "suggestion_records_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "suggestions" ADD CONSTRAINT "suggestions_fork_id_document_forks_id_fkey" FOREIGN KEY ("fork_id") REFERENCES "document_forks"("id") ON DELETE CASCADE;