CREATE TYPE "document_kind" AS ENUM('resume', 'cover-letter');--> statement-breakpoint
CREATE TABLE "documents" (
	"persona_id" uuid,
	"kind" "document_kind",
	"text" text NOT NULL,
	"revision" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "documents_pkey" PRIMARY KEY("persona_id","kind"),
	CONSTRAINT "documents_text_check" CHECK (char_length("text") <= 50000),
	CONSTRAINT "documents_revision_check" CHECK ("revision" >= 1)
);
--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_persona_id_personas_id_fkey" FOREIGN KEY ("persona_id") REFERENCES "personas"("id") ON DELETE CASCADE;