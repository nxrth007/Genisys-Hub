-- AlterTable: nullable columns only, so existing rows and running code are untouched.
ALTER TABLE "Client" ADD COLUMN "billingStatus" TEXT,
ADD COLUMN "billingMembershipId" TEXT,
ADD COLUMN "billingMatchedBy" TEXT,
ADD COLUMN "billingSyncedAt" TIMESTAMP(3);
