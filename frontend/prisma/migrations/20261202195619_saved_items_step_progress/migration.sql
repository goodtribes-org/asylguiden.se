-- #33: SavedItem (generalised bookmarks keyed on Strapi documentId) and
-- StepProgress (per-step checklist). Step 1 of 2: Bookmark is NOT dropped here.
--
-- One transaction, so a failure leaves nothing half-created. Only DDL on two
-- new, empty tables plus one INSERT ... SELECT over Bookmark: fast enough for
-- the container-start migration (docs/ops/databasmigrering.md).

BEGIN;

-- CreateTable
CREATE TABLE "SavedItem" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "itemType" TEXT NOT NULL,
    "documentId" TEXT,
    "legacyArticleId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SavedItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StepProgress" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "guideDocumentId" TEXT NOT NULL,
    "stepKey" TEXT NOT NULL,
    "completedAt" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StepProgress_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SavedItem_userId_idx" ON "SavedItem"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "SavedItem_userId_itemType_documentId_key" ON "SavedItem"("userId", "itemType", "documentId");

-- CreateIndex
CREATE UNIQUE INDEX "SavedItem_userId_legacyArticleId_key" ON "SavedItem"("userId", "legacyArticleId");

-- CreateIndex
CREATE INDEX "StepProgress_userId_idx" ON "StepProgress"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "StepProgress_userId_guideDocumentId_stepKey_key" ON "StepProgress"("userId", "guideDocumentId", "stepKey");

-- AddForeignKey
ALTER TABLE "SavedItem" ADD CONSTRAINT "SavedItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StepProgress" ADD CONSTRAINT "StepProgress_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Copy every existing bookmark. Bookmark stores Strapi's numeric article id,
-- which cannot be turned into a documentId in SQL (it needs a lookup in
-- Strapi), so the row is copied with documentId NULL and the numeric id kept
-- in legacyArticleId. The app resolves it on the user's next visit
-- (frontend/src/lib/saved-items.ts). The Bookmark id (a cuid) is reused, so the
-- copy is idempotent and each SavedItem can be traced to its source row.
INSERT INTO "SavedItem" ("id", "userId", "itemType", "documentId", "legacyArticleId", "createdAt")
SELECT b."id", b."userId", 'article', NULL, b."strapiArticleId", b."createdAt"
FROM "Bookmark" b
ON CONFLICT DO NOTHING;

COMMIT;
