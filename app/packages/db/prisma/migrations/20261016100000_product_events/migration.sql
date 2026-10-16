-- откуда пришёл человек (метка ссылки из ролика)
ALTER TABLE "User" ADD COLUMN "source" TEXT;

-- события для воронки и разбора «где теряются»
CREATE TABLE "ProductEvent" (
    "id" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT,
    "tenantId" TEXT,
    "name" TEXT NOT NULL,
    "props" JSONB,
    CONSTRAINT "ProductEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ProductEvent_name_at_idx" ON "ProductEvent"("name", "at");
CREATE INDEX "ProductEvent_userId_at_idx" ON "ProductEvent"("userId", "at");
