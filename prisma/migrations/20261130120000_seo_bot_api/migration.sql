-- Bot API audit log (who did what with an owner-minted token) and a
-- read-only flag on SEO runs so an audit never opens a pull request.
-- Nothing existing is rewritten. Safe to apply on the production database.

-- AlterTable
ALTER TABLE "SeoRun" ADD COLUMN "readOnly" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "BotApiAudit" (
    "id" TEXT NOT NULL,
    "tokenId" TEXT NOT NULL,
    "tokenName" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "detail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BotApiAudit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BotApiAudit_createdAt_idx" ON "BotApiAudit"("createdAt");

-- CreateIndex
CREATE INDEX "BotApiAudit_tokenId_createdAt_idx" ON "BotApiAudit"("tokenId", "createdAt");
