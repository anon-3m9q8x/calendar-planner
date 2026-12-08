-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "travelAfterFrom" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "travelAfterTo" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "travelBeforeFrom" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "travelBeforeTo" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "Series" ADD COLUMN     "travelAfterFrom" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "travelAfterTo" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "travelBeforeFrom" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "travelBeforeTo" TEXT NOT NULL DEFAULT '';
