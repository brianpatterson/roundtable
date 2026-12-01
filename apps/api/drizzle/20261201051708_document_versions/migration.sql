CREATE TABLE "document_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"persona_id" uuid NOT NULL,
	"kind" "document_kind" NOT NULL,
	"number" integer NOT NULL,
	"label" text,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_versions_number_check" CHECK ("number" >= 1),
	CONSTRAINT "document_versions_label_check" CHECK (char_length("label") between 1 and 80),
	CONSTRAINT "document_versions_text_check" CHECK (char_length("text") between 1 and 50000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "document_versions_persona_id_kind_number_key" ON "document_versions" ("persona_id","kind","number");--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_persona_id_personas_id_fkey" FOREIGN KEY ("persona_id") REFERENCES "personas"("id") ON DELETE CASCADE;