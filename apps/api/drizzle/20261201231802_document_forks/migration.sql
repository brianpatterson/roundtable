CREATE TABLE "document_forks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"application_id" uuid NOT NULL,
	"persona_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"kind" "document_kind" NOT NULL,
	"text" text NOT NULL,
	"revision" integer NOT NULL,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_forks_text_check" CHECK (char_length("text") <= 50000),
	CONSTRAINT "document_forks_revision_check" CHECK ("revision" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "document_forks_application_id_kind_key" ON "document_forks" ("application_id","kind");--> statement-breakpoint
CREATE INDEX "document_forks_persona_id_idx" ON "document_forks" ("persona_id");--> statement-breakpoint
CREATE INDEX "document_forks_version_id_idx" ON "document_forks" ("version_id");--> statement-breakpoint
ALTER TABLE "document_forks" ADD CONSTRAINT "document_forks_persona_id_personas_id_fkey" FOREIGN KEY ("persona_id") REFERENCES "personas"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "document_forks" ADD CONSTRAINT "document_forks_version_id_document_versions_id_fkey" FOREIGN KEY ("version_id") REFERENCES "document_versions"("id");