-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "fromPlace" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "Series" ADD COLUMN     "fromPlace" TEXT NOT NULL DEFAULT '';
