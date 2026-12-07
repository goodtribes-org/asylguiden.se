-- #37: StepReport — structured experience reports per guide step.
--
-- One new, empty table: fast enough for the container-start migration
-- (docs/ops/databasmigrering.md). No free text column, and only the month of a
-- report is kept (reportedMonth is a DATE that is always the 1st).

BEGIN;

-- CreateTable
CREATE TABLE "StepReport" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "guideDocumentId" TEXT NOT NULL,
    "stepKey" TEXT NOT NULL,
    "durationBucket" TEXT,
    "officeCity" TEXT,
    "interpreter" TEXT,
    "infoAccurate" TEXT,
    "reportedMonth" DATE NOT NULL,

    CONSTRAINT "StepReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StepReport_userId_idx" ON "StepReport"("userId");

-- CreateIndex
CREATE INDEX "StepReport_guideDocumentId_reportedMonth_idx" ON "StepReport"("guideDocumentId", "reportedMonth");

-- CreateIndex
CREATE UNIQUE INDEX "StepReport_userId_guideDocumentId_stepKey_key" ON "StepReport"("userId", "guideDocumentId", "stepKey");

-- AddForeignKey
ALTER TABLE "StepReport" ADD CONSTRAINT "StepReport_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
