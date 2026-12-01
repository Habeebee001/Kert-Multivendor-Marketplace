CREATE TABLE IF NOT EXISTS listings (
  id uuid PRIMARY KEY,
  store_id uuid NOT NULL REFERENCES stores(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('product','service')),
  title text NOT NULL,
  description text NOT NULL,
  category text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS listings_public_idx ON listings(status,kind,created_at DESC);
CREATE INDEX IF NOT EXISTS listings_store_idx ON listings(store_id);
CREATE TABLE IF NOT EXISTS product_variants (
  id uuid PRIMARY KEY,
  listing_id uuid NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  name text NOT NULL,
  size text NOT NULL,
  color text NOT NULL,
  price_minor integer NOT NULL CHECK (price_minor >= 0),
  stock integer NOT NULL CHECK (stock >= 0)
);
CREATE TABLE IF NOT EXISTS service_packages (
  id uuid PRIMARY KEY,
  listing_id uuid NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL,
  price_minor integer NOT NULL CHECK (price_minor >= 0),
  delivery_days integer NOT NULL CHECK (delivery_days > 0),
  revisions integer NOT NULL CHECK (revisions >= 0)
);
