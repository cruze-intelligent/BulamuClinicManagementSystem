ALTER TABLE "ImagingRequest" ADD COLUMN "admissionId" TEXT;

CREATE INDEX "ImagingRequest_admissionId_idx" ON "ImagingRequest"("admissionId");

ALTER TABLE "ImagingRequest" ADD CONSTRAINT "ImagingRequest_admissionId_fkey"
    FOREIGN KEY ("admissionId") REFERENCES "Admission"("id") ON DELETE SET NULL ON UPDATE CASCADE;
