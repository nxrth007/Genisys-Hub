-- Sites → Changes Board (src/lib/site-changes): one new table of website changes clients asked for.
-- Ticket numbers (#1, #2...) come from its own sequence. Nothing existing changes. Safe to apply
-- on the production database.

-- CreateTable
CREATE TABLE "SiteChangeTicket" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "clientId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'new',
    "parkReason" TEXT,
    "summary" TEXT NOT NULL,
    "details" TEXT NOT NULL,
    "page" TEXT,
    "kind" TEXT,
    "quote" TEXT,
    "original" TEXT,
    "source" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "threadRef" TEXT,
    "fromLabel" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "attachments" JSONB,
    "confidence" DOUBLE PRECISION,
    "caution" TEXT,
    "clientGuess" TEXT,
    "createdBy" TEXT NOT NULL,
    "history" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SiteChangeTicket_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SiteChangeTicket_number_key" ON "SiteChangeTicket"("number");

-- CreateIndex
CREATE UNIQUE INDEX "SiteChangeTicket_sourceKey_key" ON "SiteChangeTicket"("sourceKey");

-- CreateIndex
CREATE INDEX "SiteChangeTicket_status_receivedAt_idx" ON "SiteChangeTicket"("status", "receivedAt");

-- CreateIndex
CREATE INDEX "SiteChangeTicket_clientId_idx" ON "SiteChangeTicket"("clientId");

-- AddForeignKey
ALTER TABLE "SiteChangeTicket" ADD CONSTRAINT "SiteChangeTicket_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;
