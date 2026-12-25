BEGIN;

ALTER TABLE "Profile" ADD COLUMN "setupCompleted" BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE "Profile" AS profile
SET "setupCompleted" = TRUE
WHERE profile."graduationYear" > 0
   OR profile."headline" ~ '[^[:space:]]'
   OR profile."bio" ~ '[^[:space:]]'
   OR profile."major" ~ '[^[:space:]]'
   OR profile."city" ~ '[^[:space:]]'
   OR EXISTS (
     SELECT 1 FROM "Company" AS company
     WHERE company."id" = profile."companyId" AND company."name" ~ '[^[:space:]]'
   );

COMMIT;
