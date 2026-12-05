-- A sold-out size is now open to preorder automatically; this is the admin's per-size "no preorder"
-- switch. Every existing size starts with it off, so sold-out sizes become preorder by default.

-- AlterTable
ALTER TABLE "Variant" ADD COLUMN "noPreorder" BOOLEAN NOT NULL DEFAULT false;
