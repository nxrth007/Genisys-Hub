-- The staff Knowledge Base (/knowledge, src/lib/knowledge-plan.ts): what we built or decided, where it is in the
-- Hub, and why, in plain English.
-- Additive only: one new table. Safe to apply on the production database.

-- CreateTable
CREATE TABLE "KnowledgeEntry" (
    "id" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "titleKey" TEXT NOT NULL,
    "what" TEXT NOT NULL,
    "place" TEXT,
    "href" TEXT,
    "why" TEXT,
    "createdBy" TEXT,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KnowledgeEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeEntry_titleKey_key" ON "KnowledgeEntry"("titleKey");
