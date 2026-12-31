DROP INDEX "skills_user_id_name_key";--> statement-breakpoint
CREATE UNIQUE INDEX "skills_user_id_top_name_key" ON "skills" ("user_id",lower("name")) WHERE "parent_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "skills_user_id_parent_id_name_key" ON "skills" ("user_id","parent_id",lower("name")) WHERE "parent_id" is not null;