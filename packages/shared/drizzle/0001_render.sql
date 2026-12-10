CREATE TYPE "public"."render_status" AS ENUM('pending', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."render_target" AS ENUM('download', 'create', 'version');--> statement-breakpoint
CREATE TABLE "render" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"batch_id" uuid,
	"template_id" text NOT NULL,
	"commit_sha" text NOT NULL,
	"file_name" text NOT NULL,
	"target" "render_target" NOT NULL,
	"status" "render_status" DEFAULT 'pending' NOT NULL,
	"error" text,
	"dms" text,
	"binding_id" text,
	"dms_repository_id" text,
	"dms_parent_id" text,
	"dms_object_id" text,
	"dms_version_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "render" ADD CONSTRAINT "render_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "render_user_id_created_at_idx" ON "render" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "render_batch_id_idx" ON "render" USING btree ("batch_id");