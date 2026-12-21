-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT,
    "changeSeq" INTEGER NOT NULL DEFAULT 0,
    "settings" JSONB NOT NULL DEFAULT '{"depPrep":5,"arrPrep":5,"buffer":10,"sort":"fast"}',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Credential" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "credentialId" TEXT NOT NULL,
    "publicKey" BLOB NOT NULL,
    "counter" BIGINT NOT NULL DEFAULT 0,
    "transports" JSONB NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Credential_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "idHash" TEXT NOT NULL,
    "expiresAt" DATETIME NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Session_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Event" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "startAt" DATETIME,
    "endAt" DATETIME,
    "date" DATETIME NOT NULL,
    "allDay" BOOLEAN NOT NULL DEFAULT false,
    "tz" TEXT NOT NULL DEFAULT 'Asia/Tokyo',
    "title" TEXT NOT NULL,
    "place" TEXT NOT NULL DEFAULT '',
    "fromPlace" TEXT NOT NULL DEFAULT '',
    "returnFrom" TEXT NOT NULL DEFAULT '',
    "inGap" BOOLEAN NOT NULL DEFAULT false,
    "url" TEXT NOT NULL DEFAULT '',
    "mark" TEXT NOT NULL DEFAULT '',
    "trip" JSONB,
    "travelBefore" INTEGER NOT NULL DEFAULT 0,
    "travelAfter" INTEGER NOT NULL DEFAULT 0,
    "travelBeforeFrom" TEXT NOT NULL DEFAULT '',
    "travelBeforeTo" TEXT NOT NULL DEFAULT '',
    "travelAfterFrom" TEXT NOT NULL DEFAULT '',
    "travelAfterTo" TEXT NOT NULL DEFAULT '',
    "cat" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "fixed" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT NOT NULL DEFAULT '',
    "version" INTEGER NOT NULL DEFAULT 1,
    "deletedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Series" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "startTime" TEXT,
    "endTime" TEXT,
    "allDay" BOOLEAN NOT NULL DEFAULT false,
    "tz" TEXT NOT NULL DEFAULT 'Asia/Tokyo',
    "place" TEXT NOT NULL DEFAULT '',
    "fromPlace" TEXT NOT NULL DEFAULT '',
    "returnFrom" TEXT NOT NULL DEFAULT '',
    "inGap" BOOLEAN NOT NULL DEFAULT false,
    "url" TEXT NOT NULL DEFAULT '',
    "mark" TEXT NOT NULL DEFAULT '',
    "trip" JSONB,
    "travelBefore" INTEGER NOT NULL DEFAULT 0,
    "travelAfter" INTEGER NOT NULL DEFAULT 0,
    "travelBeforeFrom" TEXT NOT NULL DEFAULT '',
    "travelBeforeTo" TEXT NOT NULL DEFAULT '',
    "travelAfterFrom" TEXT NOT NULL DEFAULT '',
    "travelAfterTo" TEXT NOT NULL DEFAULT '',
    "cat" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "fixed" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT NOT NULL DEFAULT '',
    "days" JSONB NOT NULL,
    "fromDate" DATETIME NOT NULL,
    "untilDate" DATETIME,
    "rrule" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "deletedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "SeriesException" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "seriesId" TEXT NOT NULL,
    "date" DATETIME NOT NULL,
    "cancelled" BOOLEAN NOT NULL DEFAULT false,
    "override" JSONB NOT NULL DEFAULT '{}',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SeriesException_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "Series" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Place" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "address" TEXT NOT NULL DEFAULT '',
    "isHome" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "deletedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Route" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "a" TEXT NOT NULL,
    "b" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "min" INTEGER NOT NULL,
    "tr" INTEGER NOT NULL DEFAULT 0,
    "walk" INTEGER NOT NULL DEFAULT 0,
    "fare" INTEGER,
    "freq" INTEGER,
    "note" TEXT NOT NULL DEFAULT '',
    "version" INTEGER NOT NULL DEFAULT 1,
    "deletedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "IdempotencyKey" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "status" INTEGER NOT NULL,
    "response" JSONB NOT NULL,
    "expiresAt" DATETIME NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "PushSubscription" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "userAgent" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "refId" TEXT NOT NULL DEFAULT '',
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "scheduleAt" DATETIME NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'pending',
    "sentAt" DATETIME,
    "readAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Connection" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'verifying',
    "scopes" JSONB NOT NULL,
    "direction" TEXT NOT NULL DEFAULT 'inbound',
    "tokenHash" TEXT,
    "secretEnc" TEXT,
    "config" JSONB NOT NULL DEFAULT '{}',
    "lastSuccessAt" DATETIME,
    "lastError" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "WebhookDelivery" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "detail" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "ExternalMapping" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "localId" TEXT NOT NULL,
    "remoteVersion" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Proposal" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "connectionId" TEXT,
    "source" TEXT NOT NULL,
    "externalId" TEXT NOT NULL DEFAULT '',
    "kind" TEXT NOT NULL,
    "targetId" TEXT,
    "payload" JSONB NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'pending',
    "dedupeKey" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Actual" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "eventKey" TEXT NOT NULL,
    "date" DATETIME NOT NULL,
    "startAt" DATETIME,
    "endAt" DATETIME,
    "done" BOOLEAN NOT NULL DEFAULT false,
    "cost" INTEGER,
    "currency" TEXT NOT NULL DEFAULT 'JPY',
    "distanceM" INTEGER,
    "note" TEXT NOT NULL DEFAULT '',
    "source" TEXT NOT NULL DEFAULT 'self',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "UsageCounter" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "estYen" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "GoogleIdentity" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "sub" TEXT NOT NULL,
    "email" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "DayTodo" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "date" DATETIME NOT NULL,
    "title" TEXT NOT NULL,
    "done" BOOLEAN NOT NULL DEFAULT false,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "WidgetToken" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsed" DATETIME
);

-- CreateTable
CREATE TABLE "Anniversary" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'anniv',
    "month" INTEGER NOT NULL,
    "day" INTEGER NOT NULL,
    "year" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "Credential_credentialId_key" ON "Credential"("credentialId");

-- CreateIndex
CREATE UNIQUE INDEX "Session_idHash_key" ON "Session"("idHash");

-- CreateIndex
CREATE INDEX "Event_ownerId_date_idx" ON "Event"("ownerId", "date");

-- CreateIndex
CREATE INDEX "Series_ownerId_idx" ON "Series"("ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "SeriesException_seriesId_date_key" ON "SeriesException"("seriesId", "date");

-- CreateIndex
CREATE INDEX "Place_ownerId_idx" ON "Place"("ownerId");

-- CreateIndex
CREATE INDEX "Route_ownerId_idx" ON "Route"("ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "IdempotencyKey_key_ownerId_key" ON "IdempotencyKey"("key", "ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "PushSubscription_endpoint_key" ON "PushSubscription"("endpoint");

-- CreateIndex
CREATE INDEX "PushSubscription_ownerId_idx" ON "PushSubscription"("ownerId");

-- CreateIndex
CREATE INDEX "Notification_state_scheduleAt_idx" ON "Notification"("state", "scheduleAt");

-- CreateIndex
CREATE UNIQUE INDEX "Notification_ownerId_dedupeKey_key" ON "Notification"("ownerId", "dedupeKey");

-- CreateIndex
CREATE UNIQUE INDEX "Connection_tokenHash_key" ON "Connection"("tokenHash");

-- CreateIndex
CREATE INDEX "Connection_ownerId_idx" ON "Connection"("ownerId");

-- CreateIndex
CREATE INDEX "WebhookDelivery_ownerId_createdAt_idx" ON "WebhookDelivery"("ownerId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "WebhookDelivery_connectionId_eventId_key" ON "WebhookDelivery"("connectionId", "eventId");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalMapping_connectionId_externalId_key" ON "ExternalMapping"("connectionId", "externalId");

-- CreateIndex
CREATE INDEX "Proposal_ownerId_state_idx" ON "Proposal"("ownerId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "Proposal_ownerId_dedupeKey_key" ON "Proposal"("ownerId", "dedupeKey");

-- CreateIndex
CREATE INDEX "Actual_ownerId_date_idx" ON "Actual"("ownerId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "Actual_ownerId_eventKey_key" ON "Actual"("ownerId", "eventKey");

-- CreateIndex
CREATE UNIQUE INDEX "UsageCounter_ownerId_month_sku_key" ON "UsageCounter"("ownerId", "month", "sku");

-- CreateIndex
CREATE UNIQUE INDEX "GoogleIdentity_sub_key" ON "GoogleIdentity"("sub");

-- CreateIndex
CREATE INDEX "DayTodo_ownerId_date_idx" ON "DayTodo"("ownerId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "WidgetToken_ownerId_key" ON "WidgetToken"("ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "WidgetToken_tokenHash_key" ON "WidgetToken"("tokenHash");

-- CreateIndex
CREATE INDEX "Anniversary_ownerId_idx" ON "Anniversary"("ownerId");

