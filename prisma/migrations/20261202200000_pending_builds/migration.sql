-- Pending builds (docs/pending-builds/README.md): one new table, the queue Genisys Hub Bot writes
-- client requests to and Claude Code posts back on. Ticket numbers (#001, #002...) come from its own
-- sequence. Nothing existing changes. Safe to apply on the production database.
-- Billing rule: Alex's Claude Max plan only. Nothing for this queue calls the Anthropic API.

-- CreateTable
CREATE TABLE "PendingBuild" (
    "id" TEXT NOT NULL,
    "ticketNumber" SERIAL NOT NULL,
    "clientName" TEXT NOT NULL,
    "repoUrl" TEXT NOT NULL,
    "request" TEXT NOT NULL,
    "clientQuote" TEXT,
    "priority" TEXT NOT NULL DEFAULT 'normal',
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "cancelReason" TEXT,
    "builtSummary" TEXT,
    "prUrl" TEXT,
    "merged" BOOLEAN NOT NULL DEFAULT false,
    "mergedAt" TIMESTAMP(3),
    "blockers" TEXT,
    "reportedAt" TIMESTAMP(3),
    "answers" TEXT,
    "answeredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PendingBuild_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PendingBuild_ticketNumber_key" ON "PendingBuild"("ticketNumber");

-- CreateIndex
CREATE INDEX "PendingBuild_status_receivedAt_idx" ON "PendingBuild"("status", "receivedAt");
