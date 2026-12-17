-- Win-back: a trial ends, the first $297 charge declines, and the Hub runs a
-- three-message recovery sequence behind approval, dry-run and kill-switch
-- rails (src/lib/winback). New tables only. Safe to apply on the production
-- database.

-- CreateTable
CREATE TABLE "WinbackCampaign" (
    "id" TEXT NOT NULL,
    "clientId" TEXT,
    "stripeInvoiceId" TEXT NOT NULL,
    "stripeSubscriptionId" TEXT NOT NULL,
    "stripeCustomerId" TEXT NOT NULL,
    "customerEmail" TEXT,
    "customerName" TEXT,
    "customerPhone" TEXT,
    "failedAt" TIMESTAMP(3) NOT NULL,
    "amountDueCents" INTEGER,
    "declineCode" TEXT,
    "attemptCount" INTEGER NOT NULL DEFAULT 1,
    "billingReason" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "approved" BOOLEAN NOT NULL DEFAULT false,
    "approvedBy" TEXT,
    "approvedAt" TIMESTAMP(3),
    "offerCouponId" TEXT,
    "offerPromoCodeId" TEXT,
    "offerPromoCode" TEXT,
    "offerToken" TEXT NOT NULL,
    "offerAppliedAt" TIMESTAMP(3),
    "offerError" TEXT,
    "seoSnapshot" JSONB,
    "seoTier" INTEGER,
    "stoppedReason" TEXT,
    "ghlContactId" TEXT,
    "ghlConversationId" TEXT,
    "source" TEXT NOT NULL DEFAULT 'webhook',
    "livemode" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WinbackCampaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WinbackMessage" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "step" INTEGER NOT NULL,
    "channel" TEXT NOT NULL,
    "dueAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'queued',
    "approved" BOOLEAN NOT NULL DEFAULT false,
    "renderedSubject" TEXT,
    "renderedBody" TEXT,
    "providerId" TEXT,
    "ghlConversationId" TEXT,
    "dryRunAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WinbackMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WinbackLog" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT,
    "messageId" TEXT,
    "action" TEXT NOT NULL,
    "detail" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WinbackLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WinbackCampaign_stripeInvoiceId_key" ON "WinbackCampaign"("stripeInvoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "WinbackCampaign_offerToken_key" ON "WinbackCampaign"("offerToken");

-- CreateIndex
CREATE INDEX "WinbackCampaign_status_idx" ON "WinbackCampaign"("status");

-- CreateIndex
CREATE INDEX "WinbackCampaign_stripeCustomerId_idx" ON "WinbackCampaign"("stripeCustomerId");

-- CreateIndex
CREATE UNIQUE INDEX "WinbackMessage_campaignId_step_channel_key" ON "WinbackMessage"("campaignId", "step", "channel");

-- CreateIndex
CREATE INDEX "WinbackMessage_status_dueAt_idx" ON "WinbackMessage"("status", "dueAt");

-- CreateIndex
CREATE INDEX "WinbackLog_campaignId_createdAt_idx" ON "WinbackLog"("campaignId", "createdAt");

-- AddForeignKey
ALTER TABLE "WinbackCampaign" ADD CONSTRAINT "WinbackCampaign_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WinbackMessage" ADD CONSTRAINT "WinbackMessage_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "WinbackCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WinbackLog" ADD CONSTRAINT "WinbackLog_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "WinbackCampaign"("id") ON DELETE SET NULL ON UPDATE CASCADE;
