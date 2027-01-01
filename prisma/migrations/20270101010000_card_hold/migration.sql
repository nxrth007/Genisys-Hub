-- The $1 card check before a free trial on Tagada (src/lib/card-hold.ts): each try, until the $1 is cancelled.
CREATE TABLE "CardHold" (
    "id" TEXT NOT NULL,
    "signupId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "mode" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "instrumentId" TEXT NOT NULL,
    "cardFunding" TEXT,
    "cardBrand" TEXT,
    "cardLast4" TEXT,
    "state" TEXT NOT NULL DEFAULT 'open',
    "declineReason" TEXT,
    "approvedAt" TIMESTAMP(3),
    "releasedAt" TIMESTAMP(3),
    "releaseTries" INTEGER NOT NULL DEFAULT 0,
    "subscriptionId" TEXT,
    "trialTries" INTEGER NOT NULL DEFAULT 0,
    "nextChargeAt" TIMESTAMP(3),
    "remindedAt" TIMESTAMP(3),
    "toldAt" TIMESTAMP(3),
    "lastError" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CardHold_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CardHold_paymentId_key" ON "CardHold"("paymentId");
CREATE UNIQUE INDEX "CardHold_subscriptionId_key" ON "CardHold"("subscriptionId");
CREATE INDEX "CardHold_signupId_idx" ON "CardHold"("signupId");
CREATE INDEX "CardHold_email_idx" ON "CardHold"("email");
CREATE INDEX "CardHold_state_createdAt_idx" ON "CardHold"("state", "createdAt");
