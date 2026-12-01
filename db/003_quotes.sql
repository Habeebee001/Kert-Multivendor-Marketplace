CREATE TABLE IF NOT EXISTS quote_requests (
  id uuid PRIMARY KEY,
  listing_id uuid NOT NULL REFERENCES listings(id) ON DELETE RESTRICT,
  buyer_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  market text NOT NULL CHECK (market IN ('US','UK')),
  requirements text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','quoted','accepted','declined')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS quote_requests_buyer_idx ON quote_requests(buyer_id,created_at DESC);
CREATE INDEX IF NOT EXISTS quote_requests_listing_idx ON quote_requests(listing_id,created_at DESC);
CREATE TABLE IF NOT EXISTS quotes (
  id uuid PRIMARY KEY,
  request_id uuid NOT NULL UNIQUE REFERENCES quote_requests(id) ON DELETE RESTRICT,
  seller_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  scope text NOT NULL,
  price_minor integer NOT NULL CHECK (price_minor >= 0),
  currency text NOT NULL CHECK (currency IN ('USD','GBP')),
  delivery_days integer NOT NULL CHECK (delivery_days > 0),
  revisions integer NOT NULL CHECK (revisions >= 0),
  expires_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'offered' CHECK (status IN ('offered','accepted','declined')),
  responded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
