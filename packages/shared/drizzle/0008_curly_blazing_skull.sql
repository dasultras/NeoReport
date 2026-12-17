CREATE TABLE "group_mapping" (
	"group_id" uuid NOT NULL,
	"issuer" text NOT NULL,
	"external_group" text NOT NULL,
	CONSTRAINT "group_mapping_group_id_issuer_external_group_pk" PRIMARY KEY("group_id","issuer","external_group")
);
--> statement-breakpoint
CREATE TABLE "group_member" (
	"group_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	CONSTRAINT "group_member_group_id_user_id_pk" PRIMARY KEY("group_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "local_group" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "local_group_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "template_repository" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"url" text NOT NULL,
	"branch" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "render" ADD COLUMN "template_repo_id" text NOT NULL;--> statement-breakpoint
ALTER TABLE "group_mapping" ADD CONSTRAINT "group_mapping_group_id_local_group_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."local_group"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_member" ADD CONSTRAINT "group_member_group_id_local_group_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."local_group"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_member" ADD CONSTRAINT "group_member_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "group_member_user_idx" ON "group_member" USING btree ("user_id");