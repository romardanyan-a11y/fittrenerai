-- AlterTable
ALTER TABLE "ClientProgram" ADD COLUMN     "schedule" JSONB;

-- AlterTable
ALTER TABLE "Workout" ADD COLUMN     "programDay" INTEGER,
ADD COLUMN     "programWeek" INTEGER;
