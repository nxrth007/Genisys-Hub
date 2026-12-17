-- The onboarding form's "Business Name for Your Website (DBA)" answer (2026-12-17): the name
-- customers see, asked under Legal Business Name. One nullable column; earlier intakes stay blank.
-- Safe to apply on the production database.

-- AlterTable
ALTER TABLE "ClientIntake" ADD COLUMN "dbaName" TEXT;
