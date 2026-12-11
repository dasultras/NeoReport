-- Custom SQL migration file, put your code below! --
WITH new_organization AS (
	INSERT INTO "organization" ("id", "name", "slug", "created_at")
	VALUES (gen_random_uuid()::text, 'NeoReport', 'neoreport', now())
	ON CONFLICT ("slug") DO NOTHING
	RETURNING "id"
)
INSERT INTO "member" ("id", "organization_id", "user_id", "role", "created_at")
SELECT gen_random_uuid()::text, new_organization."id", "user"."id", 'member', now()
FROM "user" CROSS JOIN new_organization
WHERE EXISTS (SELECT 1 FROM "account" WHERE "user_id" = "user"."id" AND "provider_id" = 'oidc')
ON CONFLICT ("organization_id", "user_id") DO NOTHING;
