-- The Clients page's Churn and Un-churn log (src/lib/churn.ts): one row per press, holding the
-- domain, the nameserver check, every DNS record removed or put back (in full), the redirects
-- added or removed, Porkbun's warnings and the status before and after. A new table only.
-- Safe to apply on the production database.

-- CreateTable
CREATE TABLE "ClientChurnLog" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'running',
    "lock" TEXT,
    "by" TEXT NOT NULL,
    "domain" TEXT,
    "undoesId" TEXT,
    "fromLifecycle" TEXT,
    "toLifecycle" TEXT,
    "log" JSONB NOT NULL DEFAULT '{}',
    "error" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientChurnLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ClientChurnLog_attemptId_key" ON "ClientChurnLog"("attemptId");

-- CreateIndex
CREATE INDEX "ClientChurnLog_clientId_startedAt_idx" ON "ClientChurnLog"("clientId", "startedAt");

-- One run per client at a time: a running row holds lock = 'running' (NULLs don't collide).
-- CreateIndex
CREATE UNIQUE INDEX "ClientChurnLog_clientId_lock_key" ON "ClientChurnLog"("clientId", "lock");

-- AddForeignKey
ALTER TABLE "ClientChurnLog" ADD CONSTRAINT "ClientChurnLog_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
