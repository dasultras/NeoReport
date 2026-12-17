CREATE TABLE "dms_group_mapping" (
	"origin" text NOT NULL,
	"group_id" uuid NOT NULL,
	"groups" jsonb NOT NULL,
	CONSTRAINT "dms_group_mapping_origin_group_id_pk" PRIMARY KEY("origin","group_id")
);
--> statement-breakpoint
CREATE TABLE "dms_login" (
	"origin" text PRIMARY KEY NOT NULL,
	"require_oidc" boolean NOT NULL
);
--> statement-breakpoint
ALTER TABLE "dms_group_mapping" ADD CONSTRAINT "dms_group_mapping_group_id_local_group_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."local_group"("id") ON DELETE cascade ON UPDATE no action;