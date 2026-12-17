CREATE TABLE "dms_identity" (
	"id" text PRIMARY KEY NOT NULL,
	"origin" text NOT NULL,
	"subject" text NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"local_user_id" text,
	CONSTRAINT "dms_identity_local_user_id_unique" UNIQUE("local_user_id")
);
--> statement-breakpoint
ALTER TABLE "dms_identity" ADD CONSTRAINT "dms_identity_local_user_id_user_id_fk" FOREIGN KEY ("local_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;