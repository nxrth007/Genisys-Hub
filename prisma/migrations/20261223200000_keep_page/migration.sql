-- A client's private "keep your site" page (/keep/<token>, src/lib/keep): the offer behind the link, whether they
-- opened it, and what they answered, with the exact words they agreed to.
-- Additive only: one new table. Safe to apply on the production database.

-- CreateTable
CREATE TABLE "KeepPage" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "startsOn" TEXT,
    "createdBy" TEXT,
    "opens" INTEGER NOT NULL DEFAULT 0,
    "firstOpenedAt" TIMESTAMP(3),
    "lastOpenedAt" TIMESTAMP(3),
    "answer" TEXT,
    "answeredAt" TIMESTAMP(3),
    "answerName" TEXT,
    "answerNote" TEXT,
    "answerIp" TEXT,
    "answerUserAgent" TEXT,
    "answerTerms" TEXT,
    "answerHash" TEXT,
    "answerShown" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KeepPage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "KeepPage_clientId_key" ON "KeepPage"("clientId");

-- CreateIndex
CREATE UNIQUE INDEX "KeepPage_token_key" ON "KeepPage"("token");

-- AddForeignKey
ALTER TABLE "KeepPage" ADD CONSTRAINT "KeepPage_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
