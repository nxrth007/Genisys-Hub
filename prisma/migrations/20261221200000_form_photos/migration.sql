-- Photos sent in with a Genisys OS website form or chat (src/lib/hl/form-photos.ts), on forms with photo
-- upload switched on. Off by default, so nothing changes on any form until it's turned on.
-- Additive only: one new table. Safe to apply on the production database.

-- CreateTable
CREATE TABLE "HlFormPhoto" (
    "id" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "content" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HlFormPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "HlFormPhoto_submissionId_position_idx" ON "HlFormPhoto"("submissionId", "position");

-- AddForeignKey
ALTER TABLE "HlFormPhoto" ADD CONSTRAINT "HlFormPhoto_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "HlFormSubmission"("id") ON DELETE CASCADE ON UPDATE CASCADE;
