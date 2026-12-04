-- CreateTable
CREATE TABLE "DayTodo" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "title" TEXT NOT NULL,
    "done" BOOLEAN NOT NULL DEFAULT false,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "DayTodo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WidgetToken" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsed" TIMESTAMPTZ,

    CONSTRAINT "WidgetToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DayTodo_ownerId_date_idx" ON "DayTodo"("ownerId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "WidgetToken_ownerId_key" ON "WidgetToken"("ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "WidgetToken_tokenHash_key" ON "WidgetToken"("tokenHash");
