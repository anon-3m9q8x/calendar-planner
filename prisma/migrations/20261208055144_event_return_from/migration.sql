-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "returnFrom" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "Series" ADD COLUMN     "returnFrom" TEXT NOT NULL DEFAULT '';
