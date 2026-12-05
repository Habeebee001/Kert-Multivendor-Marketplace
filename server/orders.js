const { randomUUID, createHash } = require('node:crypto');
// These are test records, not financial transactions or fulfillment instructions.
function createOrderStore(pool) {
  return {
    async createTestOrder(buyerId, input) {
      const client=await pool.connect();
      const fingerprint=createHash('sha256').update(JSON.stringify(input)).digest('hex');
      try {
        await client.query('BEGIN');
        // Serialize idempotency keys for this buyer, including concurrent first requests.
        await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[buyerId]);
        const previous=(await client.query('SELECT * FROM test_orders WHERE buyer_id=$1 AND request_key=$2',[buyerId,input.requestKey])).rows[0];
        if (previous) { await client.query('COMMIT'); return previous.request_fingerprint===fingerprint ? {order:previous,replayed:true} : {conflict:true}; }
        let listing, terms, price, quantity, variantId=null, quoteId=null, currency;
        if (input.kind==='product') {
          // Lock listing before variant; unpublish and seller edits must complete before selection.
          listing=(await client.query("SELECT l.id,l.title,s.owner_id,s.name AS seller_name,s.market FROM listings l JOIN stores s ON s.id=l.store_id WHERE l.id=$1 AND l.kind='product' AND l.status='published' AND s.market=$2 AND s.owner_id<>$3 FOR UPDATE OF l",[input.listingId,input.country,buyerId])).rows[0];
          if (!listing) { await client.query('ROLLBACK'); return null; }
          const variant=(await client.query('UPDATE product_variants SET stock=stock-$3,revision=revision+1 WHERE id=$1 AND listing_id=$2 AND stock >= $3 RETURNING id,name,size,color,price_minor',[input.variantId,listing.id,input.quantity])).rows[0];
          if (!variant) { await client.query('ROLLBACK'); return null; }
          variantId=variant.id; quantity=input.quantity;price=variant.price_minor;terms={variantName:variant.name,size:variant.size,color:variant.color};currency=listing.market==='US'?'USD':'GBP';
        } else {
          const quote=(await client.query("SELECT q.id,q.seller_id,q.scope,q.price_minor,q.currency,q.delivery_days,q.revisions,r.listing_id,r.market,l.title,s.name AS seller_name FROM quotes q JOIN quote_requests r ON r.id=q.request_id JOIN listings l ON l.id=r.listing_id JOIN stores s ON s.id=l.store_id WHERE q.id=$1 AND q.status='accepted' AND r.status='accepted' AND r.buyer_id=$2 AND r.market=$3 AND q.seller_id<>$2 FOR UPDATE OF q",[input.quoteId,buyerId,input.country])).rows[0];
          if (!quote || (await client.query('SELECT id FROM test_orders WHERE quote_id=$1',[input.quoteId])).rows.length) { await client.query('ROLLBACK'); return null; }
          listing={id:quote.listing_id,title:quote.title,owner_id:quote.seller_id,seller_name:quote.seller_name,market:quote.market};
          quoteId=quote.id;quantity=1;price=quote.price_minor;currency=quote.currency;terms={scope:quote.scope,deliveryDays:quote.delivery_days,revisions:quote.revisions};
        }
        const result=await client.query('INSERT INTO test_orders (id,buyer_id,seller_id,listing_id,variant_id,quote_id,request_key,request_fingerprint,kind,market,declared_country,title,seller_name,terms,quantity,unit_price_minor,total_minor,currency) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *',[randomUUID(),buyerId,listing.owner_id,listing.id,variantId,quoteId,input.requestKey,fingerprint,input.kind,listing.market,listing.title,listing.seller_name,JSON.stringify(terms),quantity,price,price*quantity,currency]);
        await client.query('COMMIT'); return {order:result.rows[0],replayed:false};
      } catch(error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
    },
    async listTestOrders(userId, seller) {
      return (await pool.query(`SELECT id,kind,market,title,seller_name,terms,quantity,unit_price_minor,total_minor,currency,status,created_at,updated_at FROM test_orders WHERE ${seller?'seller_id':'buyer_id'}=$1 ORDER BY created_at DESC,id DESC LIMIT 100`,[userId])).rows;
    },
    async closeTestOrder(userId, orderId, seller) {
      const client=await pool.connect();
      try {
        await client.query('BEGIN');
        const order=(await client.query(`UPDATE test_orders SET status=$3,updated_at=now() WHERE id=$1 AND ${seller?'seller_id':'buyer_id'}=$2 AND status='pending' RETURNING id,kind,variant_id,quantity,status`,[orderId,userId,seller?'declined':'cancelled'])).rows[0];
        if (!order) { await client.query('ROLLBACK'); return null; }
        if (order.kind==='product') await client.query('UPDATE product_variants SET stock=stock+$2,revision=revision+1 WHERE id=$1',[order.variant_id,order.quantity]);
        await client.query('COMMIT'); return {id:order.id,status:order.status};
      } catch(error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
    }
  };
}
module.exports={createOrderStore};
