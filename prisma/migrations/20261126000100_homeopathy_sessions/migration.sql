CREATE TABLE "HomeopathySession" (
    "id" TEXT PRIMARY KEY,
    "clinicId" TEXT NOT NULL REFERENCES "Clinic"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "doctorId" TEXT NOT NULL REFERENCES "DoctorProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "patientId" TEXT NOT NULL REFERENCES "Patient"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "transcript" JSONB,
    "review" JSONB,
    "audio" BYTEA,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revision" INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX "HomeopathySession_clinicId_doctorId_patientId_createdAt_idx"
ON "HomeopathySession"("clinicId", "doctorId", "patientId", "createdAt");
