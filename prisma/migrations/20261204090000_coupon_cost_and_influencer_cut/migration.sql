-- Coupons: the influencer / owner behind a code, the cut they were promised, what each order earned
-- them, and the payments made to them.

-- CreateEnum
CREATE TYPE "CommissionType" AS ENUM ('PERCENT', 'FIXED');

-- AlterTable
ALTER TABLE "Discount" ADD COLUMN "influencerName" TEXT,
ADD COLUMN "influencerContact" TEXT,
ADD COLUMN "commissionType" "CommissionType",
ADD COLUMN "commissionValue" DECIMAL(10,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "DiscountRedemption" ADD COLUMN "commissionAmount" DECIMAL(10,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "CouponPayout" (
    "id" TEXT NOT NULL,
    "discountId" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL,
    "method" "FinanceMethod" NOT NULL DEFAULT 'OTHER',
    "note" TEXT,
    "recordedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CouponPayout_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CouponPayout_discountId_paidAt_idx" ON "CouponPayout"("discountId", "paidAt");

-- AddForeignKey
ALTER TABLE "CouponPayout" ADD CONSTRAINT "CouponPayout_discountId_fkey" FOREIGN KEY ("discountId") REFERENCES "Discount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
