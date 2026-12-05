const { test }=require('node:test');
const assert=require('node:assert/strict');
const { readFile }=require('node:fs/promises');
const { randomUUID }=require('node:crypto');
const { PGlite }=require('@electric-sql/pglite');
const { Pool }=require('pg');
const request=require('supertest');
const { createStore }=require('../server/store');
const { createApp }=require('../server/app');
const migrations=['001_foundation.sql','002_catalog.sql','003_quotes.sql','004_auth_rate_limits.sql','005_account_tokens.sql','006_test_orders.sql','007_inventory_revision.sql'];
async function exercise(pool,{concurrent=false}={}) {
  const app=createApp({store:createStore(pool),origin:'http://localhost:3001',enableTestOrders:true});
  const disabled=createApp({store:createStore(pool),origin:'http://localhost:3001'});
  await request(disabled).get('/api/test-orders/mine').expect(503);
  async function register(email,seller=false) {
    const agent=request.agent(app);const result=(await agent.post('/api/auth/register').send({email,password:'a secure password!',displayName:'Test'}).expect(201)).body;
    if(seller){await pool.query("UPDATE users SET role='seller' WHERE id=$1",[result.user.id]);await pool.query('INSERT INTO stores (id,owner_id,name,market,description) VALUES ($1,$2,$3,$4,$5)',[randomUUID(),result.user.id,'US Shop','US','Test shop']);}
    return {agent,id:result.user.id,csrf:result.csrfToken};
  }
  const seller=await register('seller@order.test',true),buyer=await register('buyer@order.test'),other=await register('other@order.test');
  const listing=(await seller.agent.post('/api/seller/listings').set('X-CSRF-Token',seller.csrf).send({kind:'product',title:'Linen shirt',description:'A lovely linen shirt',category:'Clothing',variants:[{name:'Classic',size:'M',color:'Blue',priceMinor:2500,stock:3}]}).expect(201)).body.listing;
  const variant=(await seller.agent.get(`/api/seller/listings/${listing.id}`)).body.listing.variants[0];
  await seller.agent.post(`/api/seller/listings/${listing.id}/publish`).set('X-CSRF-Token',seller.csrf).expect(200);
  const body={kind:'product',listingId:listing.id,variantId:variant.id,quantity:2,country:'US',requestKey:randomUUID()};
  await buyer.agent.post('/api/test-orders').send(body).expect(403);
  await buyer.agent.post('/api/test-orders').set('X-CSRF-Token',buyer.csrf).send({...body,country:'UK',requestKey:randomUUID()}).expect(409);
  await seller.agent.post('/api/test-orders').set('X-CSRF-Token',seller.csrf).send({...body,requestKey:randomUUID()}).expect(409);
  const created=(await buyer.agent.post('/api/test-orders').set('X-CSRF-Token',buyer.csrf).send(body).expect(201)).body.order;
  assert.equal(Number(created.total_minor),5000);assert.equal(created.terms.color,'Blue');
  const replay=await buyer.agent.post('/api/test-orders').set('X-CSRF-Token',buyer.csrf).send(body).expect(200);assert.equal(replay.body.order.id,created.id);assert.equal(replay.body.replayed,true);
  await buyer.agent.post('/api/test-orders').set('X-CSRF-Token',buyer.csrf).send({...body,quantity:1}).expect(409);
  await other.agent.post('/api/test-orders').set('X-CSRF-Token',other.csrf).send({...body,requestKey:randomUUID()}).expect(409);
  assert.equal((await pool.query('SELECT stock FROM product_variants WHERE id=$1',[variant.id])).rows[0].stock,1);
  const edit={kind:'product',name:'Classic',size:'M',color:'Blue',priceMinor:2500,stock:3,expectedRevision:variant.revision};
  await seller.agent.post(`/api/seller/listings/${listing.id}/options/${variant.id}`).set('X-CSRF-Token',seller.csrf).send({...edit,expectedRevision:undefined}).expect(400);
  await seller.agent.post(`/api/seller/listings/${listing.id}/options/${variant.id}`).set('X-CSRF-Token',seller.csrf).send(edit).expect(409);
  assert.equal((await pool.query('SELECT stock FROM product_variants WHERE id=$1',[variant.id])).rows[0].stock,1);
  assert.equal((await other.agent.get('/api/test-orders/mine')).body.orders.length,0);
  await other.agent.post(`/api/test-orders/${created.id}/cancel`).set('X-CSRF-Token',other.csrf).expect(409);
  assert.equal((await seller.agent.get('/api/seller/test-orders').expect(200)).body.orders.length,1);
  await seller.agent.post(`/api/seller/test-orders/${created.id}/decline`).set('X-CSRF-Token',seller.csrf).expect(200);
  await buyer.agent.post(`/api/test-orders/${created.id}/cancel`).set('X-CSRF-Token',buyer.csrf).expect(409);
  assert.equal((await pool.query('SELECT stock FROM product_variants WHERE id=$1',[variant.id])).rows[0].stock,3);
  // Even though stock returned to its previous value, the old revision remains stale.
  await seller.agent.post(`/api/seller/listings/${listing.id}/options/${variant.id}`).set('X-CSRF-Token',seller.csrf).send(edit).expect(409);
  const fresh=(await seller.agent.get(`/api/seller/listings/${listing.id}`)).body.listing.variants[0];
  await seller.agent.post(`/api/seller/listings/${listing.id}/options/${variant.id}`).set('X-CSRF-Token',seller.csrf).send({kind:'product',name:'Changed',size:'L',color:'Red',priceMinor:5000,stock:3,expectedRevision:fresh.revision}).expect(200);
  const stored=(await buyer.agent.get('/api/test-orders/mine')).body.orders[0];assert.equal(stored.terms.color,'Blue');assert.equal(Number(stored.total_minor),5000);
  const cancelled=(await buyer.agent.post('/api/test-orders').set('X-CSRF-Token',buyer.csrf).send({...body,quantity:1,requestKey:randomUUID()}).expect(201)).body.order;
  await buyer.agent.post(`/api/test-orders/${cancelled.id}/cancel`).set('X-CSRF-Token',buyer.csrf).expect(200);
  assert.equal((await pool.query('SELECT stock FROM product_variants WHERE id=$1',[variant.id])).rows[0].stock,3);
  const service=(await seller.agent.post('/api/seller/listings').set('X-CSRF-Token',seller.csrf).send({kind:'service',title:'Custom jacket',description:'A custom tailored jacket',category:'Tailoring',packages:[{name:'Basic',description:'A full jacket service',priceMinor:10000,deliveryDays:7,revisions:1}]}).expect(201)).body.listing;
  await seller.agent.post(`/api/seller/listings/${service.id}/publish`).set('X-CSRF-Token',seller.csrf).expect(200);
  const req=(await buyer.agent.post('/api/quote-requests').set('X-CSRF-Token',buyer.csrf).send({listingId:service.id,market:'US',requirements:'A custom jacket please'}).expect(201)).body.request;
  const quote=(await seller.agent.post(`/api/seller/quote-requests/${req.id}/quote`).set('X-CSRF-Token',seller.csrf).send({scope:'Create a tailored jacket',priceMinor:12000,deliveryDays:14,revisions:2,expiresAt:new Date(Date.now()+86400000).toISOString()}).expect(201)).body.quote;
  const qb={kind:'quote',quoteId:quote.id,country:'US',requestKey:randomUUID()};
  await buyer.agent.post('/api/test-orders').set('X-CSRF-Token',buyer.csrf).send(qb).expect(409);
  await buyer.agent.post(`/api/quotes/${quote.id}/respond`).set('X-CSRF-Token',buyer.csrf).send({decision:'accepted'}).expect(200);
  await other.agent.post('/api/test-orders').set('X-CSRF-Token',other.csrf).send({...qb,requestKey:randomUUID()}).expect(409);
  const quoteOrder=(await buyer.agent.post('/api/test-orders').set('X-CSRF-Token',buyer.csrf).send(qb).expect(201)).body.order;assert.equal(quoteOrder.terms.scope,'Create a tailored jacket');
  await buyer.agent.post('/api/test-orders').set('X-CSRF-Token',buyer.csrf).send({...qb,requestKey:randomUUID()}).expect(409);
  if(concurrent) {
    const before=(await seller.agent.get(`/api/seller/listings/${listing.id}`)).body.listing.variants[0];
    const [ordered,edited]=await Promise.all([
      buyer.agent.post('/api/test-orders').set('X-CSRF-Token',buyer.csrf).send({...body,quantity:1,requestKey:randomUUID()}),
      seller.agent.post(`/api/seller/listings/${listing.id}/options/${variant.id}`).set('X-CSRF-Token',seller.csrf).send({kind:'product',name:before.name,size:before.size,color:before.color,priceMinor:before.price_minor,stock:before.stock,expectedRevision:before.revision})
    ]);
    assert.equal(ordered.status,201);assert.ok([200,409].includes(edited.status));
    assert.equal((await pool.query('SELECT stock FROM product_variants WHERE id=$1',[variant.id])).rows[0].stock,2);
    await pool.query('UPDATE product_variants SET stock=1 WHERE id=$1',[variant.id]);
    const responses=await Promise.all([buyer,other].map(u=>u.agent.post('/api/test-orders').set('X-CSRF-Token',u.csrf).send({...body,quantity:1,requestKey:randomUUID()})));
    assert.deepEqual(responses.map(r=>r.status).sort(),[201,409]);assert.equal((await pool.query('SELECT stock FROM product_variants WHERE id=$1',[variant.id])).rows[0].stock,0);
  }
}
test('test order lifecycle against embedded PostgreSQL', {timeout:60000},async()=>{const db=new PGlite();try{for(const file of migrations)await db.exec(await readFile(`db/${file}`,'utf8'));const pool={query:(q,a)=>db.query(q,a),connect:async()=>({query:(q,a)=>db.query(q,a),release(){}})};await exercise(pool);}finally{await db.close();}});
test('test order lifecycle and stock concurrency against network PostgreSQL', {skip:!process.env.TEST_DATABASE_URL,timeout:60000},async()=>{const schema=`kert_order_test_${randomUUID().replaceAll('-','')}`,admin=new Pool({connectionString:process.env.TEST_DATABASE_URL});let pool;try{await admin.query(`CREATE SCHEMA "${schema}"`);pool=new Pool({connectionString:process.env.TEST_DATABASE_URL,options:`-c search_path=${schema}`});for(const file of migrations)await pool.query(await readFile(`db/${file}`,'utf8'));await exercise(pool,{concurrent:true});}finally{if(pool)await pool.end();await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);await admin.end();}});
