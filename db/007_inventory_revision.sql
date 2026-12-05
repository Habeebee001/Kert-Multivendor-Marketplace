-- Optimistic concurrency for test inventory and variant edits. Safe to reapply.
ALTER TABLE product_variants ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 0;
