-- The website-form spam screen (src/lib/hl/form-screen.ts): a Genisys OS form or chat submission now waits in
-- "screening" until it's held as a sales pitch or delivered as a lead, and a block/allow list of senders is kept
-- across clients. Every existing submission was delivered, so the new status defaults to "delivered".
-- Additive only. Safe to apply on the production database.

-- AlterTable
ALTER TABLE "HlFormSubmission" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'delivered';
ALTER TABLE "HlFormSubmission" ADD COLUMN "screen" JSONB;
ALTER TABLE "HlFormSubmission" ADD COLUMN "claimedAt" TIMESTAMP(3);
ALTER TABLE "HlFormSubmission" ADD COLUMN "senderPhone" TEXT;
ALTER TABLE "HlFormSubmission" ADD COLUMN "senderEmail" TEXT;

-- The sender of each existing submission, from the kit's own field keys (phone, email), so the same sender
-- on several clients' forms is seen from the start: the number as E.164 (toE164 in src/lib/hl/phone.ts), the
-- email lower-cased with Gmail's dots and any +tag taken off (canonicalEmail in src/lib/hl/form-screen-plan.ts).
UPDATE "HlFormSubmission" AS s
SET "senderPhone" = CASE
      WHEN d.phone LIKE '+%' THEN CASE WHEN d.digits ~ '^[1-9][0-9]{7,14}$' THEN '+' || d.digits END
      WHEN length(d.digits) = 10 AND d.digits ~ '^[2-9]' THEN '+1' || d.digits
      WHEN length(d.digits) = 11 AND d.digits ~ '^1' THEN '+' || d.digits
      ELSE NULL
    END,
    "senderEmail" = CASE
      WHEN d.email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' THEN NULL
      WHEN split_part(d.email, '@', 2) IN ('gmail.com', 'googlemail.com')
        THEN replace(split_part(split_part(d.email, '@', 1), '+', 1), '.', '') || '@gmail.com'
      ELSE split_part(split_part(d.email, '@', 1), '+', 1) || '@' || split_part(d.email, '@', 2)
    END
FROM (
  SELECT "id",
         trim(coalesce(data->>'phone', '')) AS phone,
         regexp_replace(coalesce(data->>'phone', ''), '[^0-9]', '', 'g') AS digits,
         lower(trim(coalesce(data->>'email', ''))) AS email
  FROM "HlFormSubmission"
) AS d
WHERE s."id" = d."id";

-- CreateIndex
CREATE INDEX "HlFormSubmission_status_createdAt_idx" ON "HlFormSubmission"("status", "createdAt");

-- CreateIndex
CREATE INDEX "HlFormSubmission_senderPhone_idx" ON "HlFormSubmission"("senderPhone");

-- CreateIndex
CREATE INDEX "HlFormSubmission_senderEmail_idx" ON "HlFormSubmission"("senderEmail");

-- CreateTable
CREATE TABLE "HlSenderRule" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "action" TEXT NOT NULL DEFAULT 'block',
    "reason" TEXT,
    "source" TEXT NOT NULL DEFAULT 'learned',
    "submissionId" TEXT,
    "createdBy" TEXT,
    "hits" INTEGER NOT NULL DEFAULT 0,
    "lastHitAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HlSenderRule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "HlSenderRule_kind_value_key" ON "HlSenderRule"("kind", "value");
