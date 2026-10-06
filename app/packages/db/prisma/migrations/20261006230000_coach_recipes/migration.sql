-- Рецепты тренера: видят его клиенты во вкладке «Питание»
CREATE TABLE "CoachRecipe" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "meals" TEXT[],
    "minutes" INTEGER NOT NULL,
    "servings" INTEGER NOT NULL DEFAULT 1,
    "items" JSONB NOT NULL,
    "steps" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CoachRecipe_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CoachRecipe_tenantId_idx" ON "CoachRecipe"("tenantId");
