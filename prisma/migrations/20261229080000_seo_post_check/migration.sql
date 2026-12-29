-- Where each blog post in the SEO work log is today (src/lib/disputes/seo-work.ts): live at this address, or gone.
-- Additive only: one new table. Safe to apply on the production database.

-- CreateTable
CREATE TABLE "SeoPostCheck" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "reason" TEXT,
    "lastLiveAt" TIMESTAMP(3),
    "goneSince" TIMESTAMP(3),
    "failingSince" TIMESTAMP(3),
    "checkedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SeoPostCheck_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SeoPostCheck_clientId_slug_key" ON "SeoPostCheck"("clientId", "slug");

-- AddForeignKey
ALTER TABLE "SeoPostCheck" ADD CONSTRAINT "SeoPostCheck_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
