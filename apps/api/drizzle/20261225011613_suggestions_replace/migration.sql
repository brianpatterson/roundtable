ALTER TYPE "suggestion_outcome" ADD VALUE 'replaced';--> statement-breakpoint
ALTER TABLE "suggestions" ADD COLUMN "replaced_id" uuid;--> statement-breakpoint
ALTER TABLE "suggestions" ADD COLUMN "replaced_passage" text;--> statement-breakpoint
ALTER TABLE "suggestions" ADD COLUMN "replaced_replacement" text;