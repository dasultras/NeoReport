CREATE TABLE "oidc_challenge" (
	"digest" text PRIMARY KEY NOT NULL,
	"purpose" text NOT NULL,
	"user_id" text NOT NULL,
	"session_id" text,
	"revision" uuid,
	"identity" text,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "oidc_challenge_identity_unique" UNIQUE("identity")
);
--> statement-breakpoint
CREATE TABLE "oidc_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"revision" uuid DEFAULT gen_random_uuid() NOT NULL,
	"issuer" text NOT NULL,
	"client_id" text NOT NULL,
	"discovery_url" text NOT NULL,
	"encrypted_secret" text
);
--> statement-breakpoint
CREATE TABLE "template_review" (
	"repository" text NOT NULL,
	"source_hash" text NOT NULL,
	"base" text NOT NULL,
	"sha" text NOT NULL,
	"author_id" text NOT NULL,
	"branch" text NOT NULL,
	"paths" jsonb NOT NULL,
	"templates" jsonb NOT NULL,
	CONSTRAINT "template_review_repository_sha_pk" PRIMARY KEY("repository","sha")
);
--> statement-breakpoint
ALTER TABLE "audit_event" ADD COLUMN "decision" jsonb;--> statement-breakpoint
ALTER TABLE "oidc_challenge" ADD CONSTRAINT "oidc_challenge_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;