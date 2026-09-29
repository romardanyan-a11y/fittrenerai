-- Короткий код приглашения тренера (продиктовать вслух) для смены тренера по коду.
CREATE TABLE "CoachInviteCode" (
    "code" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "coachId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CoachInviteCode_pkey" PRIMARY KEY ("code")
);
CREATE UNIQUE INDEX "CoachInviteCode_coachId_key" ON "CoachInviteCode"("coachId");
CREATE INDEX "CoachInviteCode_tenantId_idx" ON "CoachInviteCode"("tenantId");
