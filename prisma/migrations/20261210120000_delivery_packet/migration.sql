-- The Delivery Packet (src/lib/delivery-packet): each PDF sent with "Send Site Update", kept so the
-- link in the text keeps opening it (/packet/<token>); the newest 5 per client stay. A new table only.
-- Safe to apply on the production database.

-- CreateTable
CREATE TABLE "DeliveryPacket" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "business" TEXT NOT NULL,
    "pdf" BYTEA NOT NULL,
    "bytes" INTEGER NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeliveryPacket_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DeliveryPacket_token_key" ON "DeliveryPacket"("token");

-- CreateIndex
CREATE INDEX "DeliveryPacket_clientId_createdAt_idx" ON "DeliveryPacket"("clientId", "createdAt");

-- AddForeignKey
ALTER TABLE "DeliveryPacket" ADD CONSTRAINT "DeliveryPacket_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
