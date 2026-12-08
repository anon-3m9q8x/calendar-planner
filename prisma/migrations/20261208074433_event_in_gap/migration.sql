-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "inGap" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Series" ADD COLUMN     "inGap" BOOLEAN NOT NULL DEFAULT false;
