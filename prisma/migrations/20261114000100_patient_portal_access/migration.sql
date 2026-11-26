CREATE TABLE "PatientPortalAccess" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "redeemedAt" TIMESTAMP(3),
    "sessionHash" TEXT,
    "sessionExpiresAt" TIMESTAMP(3),
    "issuedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PatientPortalAccess_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PatientPortalAccess_tokenHash_key" ON "PatientPortalAccess"("tokenHash");
CREATE UNIQUE INDEX "PatientPortalAccess_sessionHash_key" ON "PatientPortalAccess"("sessionHash");
CREATE INDEX "PatientPortalAccess_patientId_idx" ON "PatientPortalAccess"("patientId");
CREATE INDEX "PatientPortalAccess_expiresAt_idx" ON "PatientPortalAccess"("expiresAt");
ALTER TABLE "PatientPortalAccess" ADD CONSTRAINT "PatientPortalAccess_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE CASCADE ON UPDATE CASCADE;
