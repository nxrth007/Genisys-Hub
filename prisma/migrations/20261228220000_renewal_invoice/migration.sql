-- CreateTable
CREATE TABLE "RenewalInvoice" (
    "id" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "customerId" TEXT,
    "clientId" TEXT,
    "token" TEXT NOT NULL,
    "name" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "amountCents" INTEGER,
    "dueOn" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'trial',
    "stripeStatus" TEXT NOT NULL,
    "stripePaused" BOOLEAN NOT NULL DEFAULT false,
    "stripeEnding" BOOLEAN NOT NULL DEFAULT false,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decision" TEXT,
    "decisionNote" TEXT,
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMP(3),
    "flag" TEXT,
    "checkedAt" TIMESTAMP(3),
    "report" JSONB,
    "sendingAt" TIMESTAMP(3),
    "emailSentAt" TIMESTAMP(3),
    "emailTo" TEXT,
    "emailError" TEXT,
    "smsSentAt" TIMESTAMP(3),
    "smsTo" TEXT,
    "smsError" TEXT,
    "opens" INTEGER NOT NULL DEFAULT 0,
    "lastOpenedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "whopMembershipId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RenewalInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RenewalInvoice_subscriptionId_key" ON "RenewalInvoice"("subscriptionId");

-- CreateIndex
CREATE UNIQUE INDEX "RenewalInvoice_token_key" ON "RenewalInvoice"("token");

-- CreateIndex
CREATE INDEX "RenewalInvoice_dueOn_idx" ON "RenewalInvoice"("dueOn");

-- CreateIndex
CREATE INDEX "RenewalInvoice_clientId_idx" ON "RenewalInvoice"("clientId");

-- AddForeignKey
ALTER TABLE "RenewalInvoice" ADD CONSTRAINT "RenewalInvoice_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;

