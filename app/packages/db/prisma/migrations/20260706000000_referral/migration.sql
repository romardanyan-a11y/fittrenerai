-- CreateTable
CREATE TABLE "Referral" (
    "id" TEXT NOT NULL,
    "referrerTenantId" TEXT NOT NULL,
    "referrerUserId" TEXT NOT NULL,
    "invitedUserId" TEXT NOT NULL,
    "invitedTenantId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'rewarded',
    "rewardPlanCode" TEXT NOT NULL DEFAULT 'pro',
    "rewardMonths" INTEGER NOT NULL DEFAULT 1,
    "rewardGrantedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Referral_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Referral_invitedUserId_key" ON "Referral"("invitedUserId");

-- CreateIndex
CREATE INDEX "Referral_referrerTenantId_idx" ON "Referral"("referrerTenantId");

-- CreateIndex
CREATE INDEX "Referral_referrerUserId_idx" ON "Referral"("referrerUserId");
