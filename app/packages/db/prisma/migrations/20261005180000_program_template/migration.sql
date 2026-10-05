-- Заготовки программ тренера («Мои заготовки»)
CREATE TABLE "ProgramTemplate" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "plan" JSONB NOT NULL,
    "meta" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProgramTemplate_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ProgramTemplate_tenantId_idx" ON "ProgramTemplate"("tenantId");
