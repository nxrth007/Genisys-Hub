-- One Lovable publish per client site and merge commit (src/lib/seo/merge-publish.ts).
CREATE TABLE "LovablePublish" (
    "id" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "repoFullName" TEXT NOT NULL,
    "commitSha" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "prNumber" INTEGER,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "publishedAt" TIMESTAMP(3),
    "error" TEXT,
    "lovableProjectId" TEXT,
    "deploymentId" TEXT,
    "nudgedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LovablePublish_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "LovablePublish_siteId_commitSha_key" ON "LovablePublish"("siteId", "commitSha");
CREATE INDEX "LovablePublish_status_updatedAt_idx" ON "LovablePublish"("status", "updatedAt");
CREATE INDEX "LovablePublish_repoFullName_createdAt_idx" ON "LovablePublish"("repoFullName", "createdAt");

ALTER TABLE "LovablePublish" ADD CONSTRAINT "LovablePublish_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "SeoSite"("id") ON DELETE CASCADE ON UPDATE CASCADE;
