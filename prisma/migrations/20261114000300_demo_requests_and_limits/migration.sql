CREATE TABLE "RequestLimit" (
    "id" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "RequestLimit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "RequestLimit_expiresAt_idx" ON "RequestLimit"("expiresAt");
CREATE TABLE "DemoRequest" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "clinic" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "doctors" INTEGER NOT NULL,
    "plan" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DemoRequest_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "DemoRequest_createdAt_idx" ON "DemoRequest"("createdAt");
