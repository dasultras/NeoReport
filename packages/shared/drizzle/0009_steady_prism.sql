CREATE TABLE "access_review" (
	"repository" text PRIMARY KEY NOT NULL,
	"source_hash" text NOT NULL,
	"base" text NOT NULL,
	"sha" text NOT NULL,
	"author_id" text NOT NULL,
	"changes" jsonb NOT NULL
);
