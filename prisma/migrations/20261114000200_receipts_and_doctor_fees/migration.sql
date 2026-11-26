ALTER TABLE "DoctorProfile" ADD COLUMN "consultationFee" DECIMAL(10,2);
CREATE TABLE "BillingReceipt" (
    "id" TEXT NOT NULL,
    "clinicId" TEXT NOT NULL,
    "billId" TEXT NOT NULL,
    "billType" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "receivedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BillingReceipt_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "BillingReceipt_clinicId_createdAt_idx" ON "BillingReceipt"("clinicId", "createdAt");
ALTER TABLE "BillingReceipt" ADD CONSTRAINT "BillingReceipt_clinicId_fkey" FOREIGN KEY ("clinicId") REFERENCES "Clinic"("id") ON DELETE CASCADE ON UPDATE CASCADE;
