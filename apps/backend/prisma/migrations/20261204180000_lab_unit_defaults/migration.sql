CREATE TABLE "LabUnitDefault" (
    "clinicId" TEXT NOT NULL,
    "parameter" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "low" DOUBLE PRECISION,
    "high" DOUBLE PRECISION,

    CONSTRAINT "LabUnitDefault_pkey" PRIMARY KEY ("clinicId","parameter")
);

ALTER TABLE "LabUnitDefault" ADD CONSTRAINT "LabUnitDefault_clinicId_fkey"
    FOREIGN KEY ("clinicId") REFERENCES "Clinic"("id") ON DELETE CASCADE ON UPDATE CASCADE;
