-- Development-only order foundation: no payment, addresses, shipping or fulfillment.
CREATE TABLE IF NOT EXISTS test_orders (
  id uuid PRIMARY KEY,
  buyer_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  seller_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  listing_id uuid NOT NULL REFERENCES listings(id) ON DELETE RESTRICT,
  variant_id uuid REFERENCES product_variants(id) ON DELETE RESTRICT,
  quote_id uuid UNIQUE REFERENCES quotes(id) ON DELETE RESTRICT,
  request_key uuid NOT NULL,
  request_fingerprint text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('product','quote')),
  market text NOT NULL CHECK (market IN ('US','UK')),
  declared_country text NOT NULL CHECK (declared_country = market),
  title text NOT NULL,
  seller_name text NOT NULL,
  terms jsonb NOT NULL,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 100),
  unit_price_minor integer NOT NULL CHECK (unit_price_minor >= 0),
  total_minor bigint NOT NULL CHECK (total_minor >= 0),
  currency text NOT NULL CHECK (currency IN ('USD','GBP')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','cancelled','declined')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (buyer_id, request_key),
  CHECK ((kind='product' AND variant_id IS NOT NULL AND quote_id IS NULL) OR (kind='quote' AND quote_id IS NOT NULL AND variant_id IS NULL))
);
CREATE INDEX IF NOT EXISTS test_orders_buyer_idx ON test_orders(buyer_id,created_at DESC);
CREATE INDEX IF NOT EXISTS test_orders_seller_idx ON test_orders(seller_id,created_at DESC);
