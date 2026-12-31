CREATE TABLE "persona_archetypes" (
	"persona_id" uuid,
	"archetype_id" uuid,
	CONSTRAINT "persona_archetypes_pkey" PRIMARY KEY("persona_id","archetype_id")
);
--> statement-breakpoint
CREATE TABLE "persona_hidden_skills" (
	"persona_id" uuid,
	"skill_id" uuid,
	CONSTRAINT "persona_hidden_skills_pkey" PRIMARY KEY("persona_id","skill_id")
);
--> statement-breakpoint
ALTER TABLE "persona_archetypes" ADD CONSTRAINT "persona_archetypes_persona_id_personas_id_fkey" FOREIGN KEY ("persona_id") REFERENCES "personas"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "persona_hidden_skills" ADD CONSTRAINT "persona_hidden_skills_persona_id_personas_id_fkey" FOREIGN KEY ("persona_id") REFERENCES "personas"("id") ON DELETE CASCADE;