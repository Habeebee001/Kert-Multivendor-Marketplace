const { randomUUID } = require('node:crypto');
const { createOrderStore } = require('./orders');
function createStore(pool) {
  return {
    ...createOrderStore(pool),
    async incrementAuthLimit(keyHash, windowMs) {
      // Bounded opportunistic cleanup; avoid retaining expired hashed network identifiers indefinitely.
      if (Math.random() < 0.01) await pool.query("DELETE FROM auth_rate_limits WHERE key_hash IN (SELECT key_hash FROM auth_rate_limits WHERE expires_at < now() ORDER BY expires_at LIMIT 250)");
      const result = await pool.query(`INSERT INTO auth_rate_limits (key_hash,hits,expires_at)
        VALUES ($1,1,clock_timestamp()+($2 * interval '1 millisecond'))
        ON CONFLICT (key_hash) DO UPDATE SET
          hits=CASE WHEN auth_rate_limits.expires_at <= clock_timestamp() THEN 1 ELSE auth_rate_limits.hits+1 END,
          expires_at=CASE WHEN auth_rate_limits.expires_at <= clock_timestamp() THEN clock_timestamp()+($2 * interval '1 millisecond') ELSE auth_rate_limits.expires_at END
        RETURNING hits,expires_at`, [keyHash,windowMs]);
      return result.rows[0];
    },
    async createUser({ email, passwordHash, displayName }) {
      const result = await pool.query('INSERT INTO users (id,email,password_hash,display_name) VALUES ($1,$2,$3,$4) RETURNING id,email,display_name,role', [randomUUID(), email, passwordHash, displayName]);
      return result.rows[0];
    },
    async findUserByEmail(email) { return (await pool.query('SELECT * FROM users WHERE email=$1', [email])).rows[0]; },
    async createSession({ tokenHash, csrfHash, userId, expiresAt, expectedPasswordHash }) {
      const client=await pool.connect();
      try {
        await client.query('BEGIN');
        const user=(await client.query('SELECT password_hash FROM users WHERE id=$1 FOR UPDATE',[userId])).rows[0];
        if (!user || (expectedPasswordHash && user.password_hash !== expectedPasswordHash)) { await client.query('ROLLBACK'); return false; }
        await client.query('INSERT INTO sessions (token_hash,csrf_hash,user_id,expires_at) VALUES ($1,$2,$3,$4)', [tokenHash,csrfHash,userId,expiresAt]);
        await client.query('COMMIT'); return true;
      } catch(error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
    },
    async issueAccountToken(userId, purpose, tokenHash, expiresAt) {
      // Keep requests independent: a malicious resend must not invalidate an earlier link.
      if (Math.random() < 0.01) await pool.query('DELETE FROM account_tokens WHERE token_hash IN (SELECT token_hash FROM account_tokens WHERE expires_at < now() ORDER BY expires_at LIMIT 250)');
      await pool.query('INSERT INTO account_tokens (token_hash,user_id,purpose,expires_at) VALUES ($1,$2,$3,$4)',[tokenHash,userId,purpose,expiresAt]);
    },
    async consumeAccountToken(tokenHash, purpose, passwordHash) {
      const client=await pool.connect();
      try {
        await client.query('BEGIN');
        const candidate=(await client.query('SELECT user_id FROM account_tokens WHERE token_hash=$1 AND purpose=$2 AND expires_at>clock_timestamp()', [tokenHash,purpose])).rows[0];
        if (!candidate) { await client.query('ROLLBACK'); return false; }
        const user=(await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[candidate.user_id])).rows[0];
        if (!user) { await client.query('ROLLBACK'); return false; }
        const valid=(await client.query('DELETE FROM account_tokens WHERE token_hash=$1 AND purpose=$2 AND expires_at>clock_timestamp() RETURNING user_id',[tokenHash,purpose])).rows[0];
        if (!valid) { await client.query('ROLLBACK'); return false; }
        if (purpose==='reset_password') {
          await client.query('UPDATE users SET password_hash=$1 WHERE id=$2',[passwordHash,user.id]);
          await client.query('DELETE FROM sessions WHERE user_id=$1',[user.id]);
        } else await client.query('UPDATE users SET email_verified_at=COALESCE(email_verified_at,now()) WHERE id=$1',[user.id]);
        await client.query('DELETE FROM account_tokens WHERE user_id=$1 AND purpose=$2',[user.id,purpose]);
        await client.query('COMMIT'); return true;
      } catch(error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
    },
    async findSession(tokenHash) {
      return (await pool.query('SELECT s.csrf_hash,u.id,u.email,u.display_name,u.role,u.email_verified_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now()', [tokenHash])).rows[0];
    },
    async updateCsrf(tokenHash, csrfHash) { await pool.query('UPDATE sessions SET csrf_hash=$1 WHERE token_hash=$2 AND expires_at>now()', [csrfHash, tokenHash]); },
    async deleteSession(tokenHash) { await pool.query('DELETE FROM sessions WHERE token_hash=$1', [tokenHash]); },
    async deleteAllSessions(userId) { await pool.query('DELETE FROM sessions WHERE user_id=$1', [userId]); },
    async createApplication(userId, input) {
      return (await pool.query('INSERT INTO seller_applications (id,user_id,store_name,market,description) VALUES ($1,$2,$3,$4,$5) RETURNING id,store_name,market,description,status,created_at', [randomUUID(),userId,input.storeName,input.market,input.description])).rows[0];
    },
    async getApplication(userId) { return (await pool.query('SELECT id,store_name,market,description,status,decision_reason,created_at,decided_at FROM seller_applications WHERE user_id=$1', [userId])).rows[0]; },
    async listApplications() { return (await pool.query("SELECT id,user_id,store_name,market,description,status,created_at FROM seller_applications WHERE status='pending' ORDER BY created_at LIMIT 100")).rows; },
    async setAdministrator(actorId, userId, role, reason) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // Lock both users in a stable order and re-check authorization inside the transaction.
        const rows = (await client.query('SELECT id,role FROM users WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE', [[actorId,userId]])).rows;
        const actor = rows.find(row => row.id === actorId);
        const target = rows.find(row => row.id === userId);
        if (!actor || actor.role !== 'superadmin' || !target || actorId === userId || !['buyer','administrator'].includes(target.role) || target.role === role) {
          await client.query('ROLLBACK'); return null;
        }
        await client.query('UPDATE users SET role=$1 WHERE id=$2', [role,userId]);
        // Revoke active sessions whenever privileged access changes.
        await client.query('DELETE FROM sessions WHERE user_id=$1', [userId]);
        await client.query('INSERT INTO audit_events (id,actor_id,action,subject_id,details) VALUES ($1,$2,$3,$4,$5)', [randomUUID(),actorId,'administrator.role_changed',userId,JSON.stringify({previousRole:target.role,newRole:role,reason})]);
        await client.query('COMMIT'); return {id:userId,role};
      } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
    },
    async createListing(userId, input) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const store = (await client.query('SELECT id FROM stores WHERE owner_id=$1', [userId])).rows[0];
        if (!store) { await client.query('ROLLBACK'); return null; }
        const id = randomUUID();
        const listing = (await client.query('INSERT INTO listings (id,store_id,kind,title,description,category) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id,kind,title,description,category,status,created_at', [id,store.id,input.kind,input.title,input.description,input.category])).rows[0];
        if (input.kind === 'product') {
          for (const item of input.variants) await client.query('INSERT INTO product_variants (id,listing_id,name,size,color,price_minor,stock) VALUES ($1,$2,$3,$4,$5,$6,$7)', [randomUUID(),id,item.name,item.size,item.color,item.priceMinor,item.stock]);
        } else {
          for (const item of input.packages) await client.query('INSERT INTO service_packages (id,listing_id,name,description,price_minor,delivery_days,revisions) VALUES ($1,$2,$3,$4,$5,$6,$7)', [randomUUID(),id,item.name,item.description,item.priceMinor,item.deliveryDays,item.revisions]);
        }
        await client.query('COMMIT'); return listing;
      } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
    },
    async listOwnListings(userId) {
      return (await pool.query('SELECT l.id,l.kind,l.title,l.description,l.category,l.status,l.created_at,s.market FROM listings l JOIN stores s ON s.id=l.store_id WHERE s.owner_id=$1 ORDER BY l.created_at DESC LIMIT 100', [userId])).rows;
    },
    async publishListing(userId, listingId) {
      return (await pool.query("UPDATE listings SET status='published',updated_at=now() WHERE id=$1 AND store_id IN (SELECT id FROM stores WHERE owner_id=$2) AND status='draft' RETURNING id,status", [listingId,userId])).rows[0];
    },
    async updateListing(userId, listingId, input) {
      return (await pool.query("UPDATE listings SET title=$3,description=$4,category=$5,updated_at=now() WHERE id=$1 AND store_id IN (SELECT id FROM stores WHERE owner_id=$2) RETURNING id,title,description,category,status",[listingId,userId,input.title,input.description,input.category])).rows[0];
    },
    async unpublishListing(userId, listingId) {
      return (await pool.query("UPDATE listings SET status='draft',updated_at=now() WHERE id=$1 AND store_id IN (SELECT id FROM stores WHERE owner_id=$2) AND status='published' RETURNING id,status",[listingId,userId])).rows[0];
    },
    async getOwnListing(userId, listingId) {
      const listing=(await pool.query('SELECT l.id,l.kind,l.title,l.description,l.category,l.status,s.market FROM listings l JOIN stores s ON s.id=l.store_id WHERE l.id=$1 AND s.owner_id=$2',[listingId,userId])).rows[0];
      if (!listing) return null;
      if (listing.kind==='product') listing.variants=(await pool.query('SELECT id,name,size,color,price_minor,stock,revision FROM product_variants WHERE listing_id=$1 ORDER BY name,id',[listingId])).rows;
      else listing.packages=(await pool.query('SELECT id,name,description,price_minor,delivery_days,revisions FROM service_packages WHERE listing_id=$1 ORDER BY price_minor,id',[listingId])).rows;
      return listing;
    },
    async addListingOption(userId, listingId, kind, item) {
      const client=await pool.connect();
      try {
        await client.query('BEGIN');
        const listing=(await client.query('SELECT l.id FROM listings l JOIN stores s ON s.id=l.store_id WHERE l.id=$1 AND l.kind=$2 AND s.owner_id=$3 FOR UPDATE OF l',[listingId,kind,userId])).rows[0];
        if (!listing) { await client.query('ROLLBACK'); return null; }
        const table=kind==='product'?'product_variants':'service_packages';
        const count=Number((await client.query(`SELECT count(*) AS count FROM ${table} WHERE listing_id=$1`,[listingId])).rows[0].count);
        if (count >= (kind==='product'?50:10)) { await client.query('ROLLBACK'); return {limitReached:true}; }
        const id=randomUUID();
        if (kind==='product') await client.query('INSERT INTO product_variants (id,listing_id,name,size,color,price_minor,stock) VALUES ($1,$2,$3,$4,$5,$6,$7)',[id,listingId,item.name,item.size,item.color,item.priceMinor,item.stock]);
        else await client.query('INSERT INTO service_packages (id,listing_id,name,description,price_minor,delivery_days,revisions) VALUES ($1,$2,$3,$4,$5,$6,$7)',[id,listingId,item.name,item.description,item.priceMinor,item.deliveryDays,item.revisions]);
        await client.query('COMMIT'); return {id};
      } catch(error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
    },
    async updateListingOption(userId, listingId, optionId, kind, item) {
      if (kind==='product') {
        const updated=(await pool.query("UPDATE product_variants SET name=$4,size=$5,color=$6,price_minor=$7,stock=$8,revision=revision+1 WHERE id=$1 AND listing_id=$2 AND revision=$9 AND EXISTS (SELECT 1 FROM listings l JOIN stores s ON s.id=l.store_id WHERE l.id=$2 AND l.kind='product' AND s.owner_id=$3) RETURNING id,revision",[optionId,listingId,userId,item.name,item.size,item.color,item.priceMinor,item.stock,item.expectedRevision])).rows[0];
        if (updated) return updated;
        const exists=(await pool.query("SELECT v.id FROM product_variants v JOIN listings l ON l.id=v.listing_id JOIN stores s ON s.id=l.store_id WHERE v.id=$1 AND l.id=$2 AND l.kind='product' AND s.owner_id=$3",[optionId,listingId,userId])).rows[0];
        return exists ? {stale:true} : null;
      }
      return (await pool.query("UPDATE service_packages SET name=$4,description=$5,price_minor=$6,delivery_days=$7,revisions=$8 WHERE id=$1 AND listing_id=$2 AND EXISTS (SELECT 1 FROM listings l JOIN stores s ON s.id=l.store_id WHERE l.id=$2 AND l.kind='service' AND s.owner_id=$3) RETURNING id",[optionId,listingId,userId,item.name,item.description,item.priceMinor,item.deliveryDays,item.revisions])).rows[0];
    },
    async browseListings(market, kind, limit, offset, query) {
      return (await pool.query("SELECT l.id,l.kind,l.title,l.description,l.category,l.created_at,s.name AS store_name,s.market,CASE WHEN s.market='US' THEN 'USD' ELSE 'GBP' END AS currency,CASE WHEN l.kind='product' THEN (SELECT min(price_minor) FROM product_variants WHERE listing_id=l.id) ELSE (SELECT min(price_minor) FROM service_packages WHERE listing_id=l.id) END AS starting_price_minor FROM listings l JOIN stores s ON s.id=l.store_id WHERE l.status='published' AND s.market=$1 AND ($2::text IS NULL OR l.kind=$2) AND ($5::text IS NULL OR position(lower($5) IN lower(l.title || ' ' || l.description || ' ' || l.category || ' ' || s.name))>0) ORDER BY l.created_at DESC,l.id DESC LIMIT $3 OFFSET $4", [market,kind,limit,offset,query || null])).rows;
    },
    async getPublicListing(id, market) {
      const listing = (await pool.query("SELECT l.id,l.kind,l.title,l.description,l.category,l.created_at,s.name AS store_name,s.market,CASE WHEN s.market='US' THEN 'USD' ELSE 'GBP' END AS currency FROM listings l JOIN stores s ON s.id=l.store_id WHERE l.id=$1 AND l.status='published' AND s.market=$2", [id,market])).rows[0];
      if (!listing) return null;
      if (listing.kind === 'product') listing.variants=(await pool.query('SELECT id,name,size,color,price_minor,stock FROM product_variants WHERE listing_id=$1 ORDER BY name,id', [id])).rows;
      else listing.packages=(await pool.query('SELECT id,name,description,price_minor,delivery_days,revisions FROM service_packages WHERE listing_id=$1 ORDER BY price_minor,id', [id])).rows;
      return listing;
    },
    async createQuoteRequest(buyerId, listingId, market, requirements) {
      const result = await pool.query("INSERT INTO quote_requests (id,listing_id,buyer_id,market,requirements) SELECT $1,l.id,$2,s.market,$3 FROM listings l JOIN stores s ON s.id=l.store_id WHERE l.id=$4 AND l.kind='service' AND l.status='published' AND s.market=$5 AND s.owner_id<>$2 RETURNING id,listing_id,buyer_id,market,requirements,status,created_at", [randomUUID(),buyerId,requirements,listingId,market]);
      return result.rows[0];
    },
    async listBuyerQuoteRequests(buyerId) {
      return (await pool.query('SELECT r.id,r.listing_id,r.market,r.requirements,r.status,r.created_at,l.title,q.id AS quote_id,q.scope,q.price_minor,q.currency,q.delivery_days,q.revisions,q.expires_at,q.status AS quote_status FROM quote_requests r JOIN listings l ON l.id=r.listing_id LEFT JOIN quotes q ON q.request_id=r.id WHERE r.buyer_id=$1 ORDER BY r.created_at DESC LIMIT 100', [buyerId])).rows;
    },
    async listSellerQuoteRequests(sellerId) {
      return (await pool.query('SELECT r.id,r.listing_id,r.market,r.requirements,r.status,r.created_at,l.title,q.id AS quote_id,q.scope,q.price_minor,q.currency,q.delivery_days,q.revisions,q.expires_at,q.status AS quote_status FROM quote_requests r JOIN listings l ON l.id=r.listing_id JOIN stores s ON s.id=l.store_id LEFT JOIN quotes q ON q.request_id=r.id WHERE s.owner_id=$1 ORDER BY r.created_at DESC LIMIT 100', [sellerId])).rows;
    },
    async createQuote(sellerId, requestId, input) {
      const client=await pool.connect();
      try {
        await client.query('BEGIN');
        const request=(await client.query("SELECT r.*,s.owner_id FROM quote_requests r JOIN listings l ON l.id=r.listing_id JOIN stores s ON s.id=l.store_id WHERE r.id=$1 AND s.owner_id=$2 FOR UPDATE OF r", [requestId,sellerId])).rows[0];
        if (!request || request.status !== 'open') { await client.query('ROLLBACK'); return null; }
        const quote=(await client.query("INSERT INTO quotes (id,request_id,seller_id,scope,price_minor,currency,delivery_days,revisions,expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id,request_id,scope,price_minor,currency,delivery_days,revisions,expires_at,status,created_at", [randomUUID(),requestId,sellerId,input.scope,input.priceMinor,request.market==='US'?'USD':'GBP',input.deliveryDays,input.revisions,input.expiresAt])).rows[0];
        await client.query("UPDATE quote_requests SET status='quoted' WHERE id=$1", [requestId]);
        await client.query('COMMIT'); return quote;
      } catch(error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
    },
    async respondToQuote(buyerId, quoteId, decision) {
      const client=await pool.connect();
      try {
        await client.query('BEGIN');
        const quote=(await client.query("SELECT q.id,q.request_id,q.status,q.expires_at FROM quotes q JOIN quote_requests r ON r.id=q.request_id WHERE q.id=$1 AND r.buyer_id=$2 AND r.status='quoted' FOR UPDATE OF q,r", [quoteId,buyerId])).rows[0];
        if (!quote || quote.status !== 'offered') { await client.query('ROLLBACK'); return null; }
        // Evaluate expiry in the database at the decision point, not client time.
        const updated=(await client.query("UPDATE quotes SET status=$1,responded_at=now() WHERE id=$2 AND status='offered' AND expires_at>clock_timestamp() RETURNING id,request_id,status,responded_at", [decision,quoteId])).rows[0];
        if (!updated) { await client.query('ROLLBACK'); return null; }
        await client.query('UPDATE quote_requests SET status=$1 WHERE id=$2', [decision,quote.request_id]);
        await client.query('COMMIT'); return updated;
      } catch(error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
    },
    async decideApplication(id, actorId, decision, reason) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await client.query('SELECT * FROM seller_applications WHERE id=$1 FOR UPDATE', [id]);
        const app = result.rows[0];
        if (!app || app.status !== 'pending') { await client.query('ROLLBACK'); return null; }
        // Recheck the applicant role under a row lock before changing it.
        const user = (await client.query('SELECT role FROM users WHERE id=$1 FOR UPDATE', [app.user_id])).rows[0];
        if (!user || user.role !== 'buyer') { await client.query('ROLLBACK'); return null; }
        await client.query('UPDATE seller_applications SET status=$1,decision_reason=$2,decided_by=$3,decided_at=now() WHERE id=$4', [decision,reason,actorId,id]);
        if (decision === 'approved') {
          await client.query('UPDATE users SET role=$1 WHERE id=$2', ['seller',app.user_id]);
          await client.query('INSERT INTO stores (id,owner_id,name,market,description) VALUES ($1,$2,$3,$4,$5)', [randomUUID(),app.user_id,app.store_name,app.market,app.description]);
        }
        await client.query('INSERT INTO audit_events (id,actor_id,action,subject_id,details) VALUES ($1,$2,$3,$4,$5)', [randomUUID(),actorId,`seller_application.${decision}`,id,JSON.stringify({reason})]);
        await client.query('COMMIT');
        return { id, status: decision };
      } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
    }
  };
}
module.exports = { createStore };
