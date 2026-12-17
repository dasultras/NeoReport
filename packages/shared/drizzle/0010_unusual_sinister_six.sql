CREATE TABLE "group_proof" (
	"identity" text PRIMARY KEY NOT NULL,
	"issuer" text NOT NULL,
	"groups" text[] NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
