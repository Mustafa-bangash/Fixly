-- AlterTable
ALTER TABLE "ProviderProfile" ADD COLUMN     "serviceAreas" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "serviceCity" TEXT;
