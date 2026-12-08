-- CreateTable
CREATE TABLE "ChatStat" (
    "day" DATE NOT NULL,
    "kind" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ChatStat_pkey" PRIMARY KEY ("day","kind","category")
);

