-- The customer's own preorder confirmation email ("Preorder placed"), sent instead of "Order placed" for
-- an order that includes a preorder item — from the website's checkout and from a sale recorded by hand.
--
-- This only ADDS a value to an enum: no existing row or value changes, so the site that is still
-- serving visitors while this runs keeps working.

-- AlterEnum
ALTER TYPE "EmailType" ADD VALUE 'PREORDER_CONFIRMED';
