-- Order stages (Placed -> Shipped -> Out for delivery -> Paid), advance payments, a history of both,
-- and the three new customer emails that go with them.
--
-- Everything here only ADDS something — no existing row or value is changed — so the site that is
-- still serving visitors while this runs keeps working, and no order moves to a different status.

-- AlterEnum: the new stage between "Shipped" and the finished order.
ALTER TYPE "OrderStatus" ADD VALUE 'OUT_FOR_DELIVERY' AFTER 'SHIPPED';

-- AlterEnum: "out for delivery", "paid" and "advance received" emails to the customer.
ALTER TYPE "EmailType" ADD VALUE 'ORDER_OUT_FOR_DELIVERY';
ALTER TYPE "EmailType" ADD VALUE 'ORDER_PAID';
ALTER TYPE "EmailType" ADD VALUE 'ORDER_ADVANCE_RECEIVED';

-- AlterTable: when an advance came in, how it was paid, and a reference for it.
ALTER TABLE "Order" ADD COLUMN     "advanceMethod" "FinanceMethod",
ADD COLUMN     "advanceNote" TEXT,
ADD COLUMN     "advancePaidAt" TIMESTAMP(3);

-- CreateTable: what happened to an order, shown on its admin page.
CREATE TABLE "OrderEvent" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "title" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "emailed" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "OrderEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OrderEvent_orderId_createdAt_idx" ON "OrderEvent"("orderId", "createdAt");

-- AddForeignKey
ALTER TABLE "OrderEvent" ADD CONSTRAINT "OrderEvent_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
