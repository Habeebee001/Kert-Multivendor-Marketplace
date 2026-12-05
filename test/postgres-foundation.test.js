// Exercises the real SQL and HTTP stack against PGlite, a PostgreSQL WASM build.
// An optional networked PostgreSQL suite uses TEST_DATABASE_URL; never use production.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const request = require('supertest');
const { PGlite } = require('@electric-sql/pglite');
const { Pool } = require('pg');
const { createStore } = require('../server/store');
const { createApp } = require('../server/app');
const schemaPaths = ['001_foundation.sql','002_catalog.sql','003_quotes.sql','004_auth_rate_limits.sql','005_account_tokens.sql','006_test_orders.sql','007_inventory_revision.sql'].map(file => path.join(__dirname, '../db', file));

async function exerciseDatabase(pool, { concurrent = false } = {}) {
  const store = createStore(pool);
  const key='a'.repeat(64);
  assert.equal((await store.incrementAuthLimit(key,900000)).hits,1);
  assert.equal((await store.incrementAuthLimit(key,900000)).hits,2);
  await pool.query("UPDATE auth_rate_limits SET expires_at=now()-interval '1 second' WHERE key_hash=$1",[key]);
  assert.equal((await store.incrementAuthLimit(key,900000)).hits,1);

  const app = createApp({ store, origin:'http://localhost:3001' });
  const buyer=request.agent(app), staff=request.agent(app);
  const password='local test password!';
  const registered=await buyer.post('/api/auth/register').send({ email:'buyer@example.test', password, displayName:'Buyer' }).expect(201);
  assert.equal(registered.body.user.role,'buyer');
  const buyerId=registered.body.user.id, buyerCsrf=registered.body.csrfToken;
  const storedUser=(await pool.query('SELECT * FROM users WHERE id=$1',[buyerId])).rows[0];
  assert.notEqual(storedUser.password_hash,password);
  const sessionRows=(await pool.query('SELECT * FROM sessions WHERE user_id=$1',[buyerId])).rows;
  assert.equal(sessionRows.length,1);
  assert.ok(!registered.headers['set-cookie'][0].includes(sessionRows[0].token_hash));
  await buyer.post('/api/seller-applications').set('X-CSRF-Token',buyerCsrf).send({storeName:'Example Shop',market:'UK',description:'Independent clothing store.'}).expect(201);
  const own=await buyer.get('/api/seller-applications/me').expect(200);
  assert.equal(own.body.application.status,'pending');
  const staffReg=await staff.post('/api/auth/register').send({email:'staff@example.test',password,displayName:'Reviewer'}).expect(201);
  await pool.query("UPDATE users SET role='administrator' WHERE id=$1",[staffReg.body.user.id]);
  const pending=await staff.get('/api/admin/seller-applications').expect(200);
  assert.equal(pending.body.applications.length,1);
  const id=own.body.application.id;
  await staff.post(`/api/admin/seller-applications/${id}/decision`).set('X-CSRF-Token',staffReg.body.csrfToken).send({decision:'approved',reason:'Application reviewed'}).expect(200);
  const {rows:stores}=await pool.query('SELECT * FROM stores WHERE owner_id=$1',[buyerId]);
  assert.equal(stores.length,1); assert.equal(stores[0].market,'UK');
  const {rows:audit}=await pool.query('SELECT * FROM audit_events WHERE subject_id=$1',[id]);
  assert.equal(audit.length,1); assert.equal(audit[0].action,'seller_application.approved');
  assert.equal((await buyer.get('/api/auth/me').expect(200)).body.user.role,'seller');
  await staff.post(`/api/admin/seller-applications/${id}/decision`).set('X-CSRF-Token',staffReg.body.csrfToken).send({decision:'rejected',reason:'Too late'}).expect(409);
  assert.equal((await pool.query('SELECT * FROM audit_events WHERE subject_id=$1',[id])).rows.length,1);
  // Staff cannot promote themselves; only a superadmin may assign administrators.
  const root=request.agent(app), candidate=request.agent(app);
  const rootReg=await root.post('/api/auth/register').send({email:'root@example.test',password,displayName:'Root'}).expect(201);
  const candidateReg=await candidate.post('/api/auth/register').send({email:'candidate@example.test',password,displayName:'Candidate'}).expect(201);
  await pool.query("UPDATE users SET role='superadmin' WHERE id=$1",[rootReg.body.user.id]);
  const candidateId=candidateReg.body.user.id;
  const rolePath=`/api/superadmin/administrators/${candidateId}/role`;
  await staff.post(rolePath).set('X-CSRF-Token',staffReg.body.csrfToken).send({role:'administrator',reason:'Staff appointment'}).expect(403);
  await candidate.post(rolePath).set('X-CSRF-Token',candidateReg.body.csrfToken).send({role:'administrator',reason:'Staff appointment'}).expect(403);
  await root.post(rolePath).send({role:'administrator',reason:'Staff appointment'}).expect(403);
  await root.post(`/api/superadmin/administrators/${buyerId}/role`).set('X-CSRF-Token',rootReg.body.csrfToken).send({role:'administrator',reason:'Staff appointment'}).expect(409);
  await root.post(rolePath).set('X-CSRF-Token',rootReg.body.csrfToken).send({role:'superadmin',reason:'Staff appointment'}).expect(400);
  await root.post(rolePath).set('X-CSRF-Token',rootReg.body.csrfToken).send({role:'administrator',reason:'Staff appointment'}).expect(200);
  await candidate.get('/api/auth/me').expect(401);
  const candidateLogin=await candidate.post('/api/auth/login').send({email:'candidate@example.test',password}).expect(200);
  assert.equal(candidateLogin.body.user.role,'administrator');
  await candidate.get('/api/admin/seller-applications').expect(200);
  await root.post(rolePath).set('X-CSRF-Token',rootReg.body.csrfToken).send({role:'buyer',reason:'Access removed'}).expect(200);
  await candidate.get('/api/auth/me').expect(401);
  const auditRoles=(await pool.query("SELECT details FROM audit_events WHERE subject_id=$1 AND action='administrator.role_changed' ORDER BY created_at",[candidateId])).rows;
  assert.equal(auditRoles.length,2); assert.equal(auditRoles[0].details.newRole,'administrator'); assert.equal(auditRoles[1].details.newRole,'buyer');
  const product={kind:'product',title:'Linen Shirt',description:'A breathable linen shirt.',category:'Shirts',variants:[{name:'Natural medium',size:'M',color:'Natural',priceMinor:4900,stock:5}]};
  const service={kind:'service',title:'Custom tailoring',description:'A custom tailored garment.',category:'Tailoring',packages:[{name:'Standard',description:'Made to your measurements.',priceMinor:12500,deliveryDays:14,revisions:1}]};
  await staff.post('/api/seller/listings').set('X-CSRF-Token',staffReg.body.csrfToken).send(product).expect(403);
  await buyer.post('/api/seller/listings').set('X-CSRF-Token',buyerCsrf).send({...product,variants:[{...product.variants[0],priceMinor:1.5}]}).expect(400);
  const productResult=await buyer.post('/api/seller/listings').set('X-CSRF-Token',buyerCsrf).send(product).expect(201);
  const productId=productResult.body.listing.id;
  const serviceResult=await buyer.post('/api/seller/listings').set('X-CSRF-Token',buyerCsrf).send(service).expect(201);
  const serviceId=serviceResult.body.listing.id;
  assert.equal((await buyer.get('/api/seller/listings').expect(200)).body.listings.length,2);
  await request(app).get(`/api/listings/${productId}?market=UK`).expect(404);
  assert.equal((await request(app).get('/api/listings?market=UK').expect(200)).body.listings.length,0);
  await buyer.post(`/api/seller/listings/${productId}/publish`).set('X-CSRF-Token',buyerCsrf).expect(200);
  await buyer.post(`/api/seller/listings/${serviceId}/publish`).set('X-CSRF-Token',buyerCsrf).expect(200);
  const uk=(await request(app).get('/api/listings?market=UK').expect(200)).body.listings;
  assert.equal(uk.length,2); assert.equal(uk.find(l=>l.id===productId).starting_price_minor,4900); assert.equal(uk[0].currency,'GBP');
  assert.equal((await request(app).get('/api/listings?market=US').expect(200)).body.listings.length,0);
  assert.equal((await request(app).get('/api/listings?market=UK&kind=service').expect(200)).body.listings.length,1);
  await request(app).get(`/api/listings/${productId}?market=US`).expect(404);
  assert.equal((await request(app).get(`/api/listings/${productId}?market=UK`).expect(200)).body.listing.variants[0].stock,5);
  assert.equal((await request(app).get(`/api/listings/${serviceId}?market=UK`).expect(200)).body.listing.packages[0].delivery_days,14);
  await request(app).get('/api/listings').expect(400);
  await request(app).get('/api/listings?market=UK&limit=101').expect(400);
  // A store collision forces an error mid-transaction; role, status and audit must roll back.
  const other=request.agent(app);
  const otherReg=await other.post('/api/auth/register').send({email:'other@example.test',password,displayName:'Other'}).expect(201);
  const otherId=otherReg.body.user.id;
  const otherApp=await other.post('/api/seller-applications').set('X-CSRF-Token',otherReg.body.csrfToken).send({storeName:'Other Store',market:'US',description:'Tailoring and custom clothing.'}).expect(201);
  await pool.query('INSERT INTO stores (id,owner_id,name,market,description) VALUES ($1,$2,$3,$4,$5)',[randomUUID(),otherId,'Collision','US','Test']);
  await staff.post(`/api/admin/seller-applications/${otherApp.body.application.id}/decision`).set('X-CSRF-Token',staffReg.body.csrfToken).send({decision:'approved',reason:'Application reviewed'}).expect(500);
  assert.equal((await pool.query('SELECT role FROM users WHERE id=$1',[otherId])).rows[0].role,'buyer');
  assert.equal((await pool.query('SELECT status FROM seller_applications WHERE id=$1',[otherApp.body.application.id])).rows[0].status,'pending');
  assert.equal((await pool.query('SELECT * FROM audit_events WHERE subject_id=$1',[otherApp.body.application.id])).rows.length,0);
  const rejected=request.agent(app);
  const rejectedReg=await rejected.post('/api/auth/register').send({email:'rejected@example.test',password,displayName:'Applicant'}).expect(201);
  const rejectedApp=await rejected.post('/api/seller-applications').set('X-CSRF-Token',rejectedReg.body.csrfToken).send({storeName:'Rejected Store',market:'US',description:'Another clothing application.'}).expect(201);
  const rejectId=rejectedApp.body.application.id;
  if (concurrent) {
    const decide = () => staff.post(`/api/admin/seller-applications/${rejectId}/decision`).set('X-CSRF-Token',staffReg.body.csrfToken).send({decision:'rejected',reason:'Review completed'});
    const outcomes=await Promise.all([decide(),decide()]);
    assert.deepEqual(outcomes.map(r=>r.status).sort(),[200,409]);
  } else {
    await staff.post(`/api/admin/seller-applications/${rejectId}/decision`).set('X-CSRF-Token',staffReg.body.csrfToken).send({decision:'rejected',reason:'Review completed'}).expect(200);
  }
  assert.equal((await rejected.get('/api/seller-applications/me').expect(200)).body.application.decision_reason,'Review completed');
  assert.equal((await pool.query('SELECT role FROM users WHERE id=$1',[rejectedReg.body.user.id])).rows[0].role,'buyer');
  assert.equal((await pool.query('SELECT * FROM stores WHERE owner_id=$1',[rejectedReg.body.user.id])).rows.length,0);
  assert.equal((await pool.query('SELECT * FROM audit_events WHERE subject_id=$1',[rejectId])).rows.length,1);
  const another=request.agent(app);
  const anotherReg=await another.post('/api/auth/register').send({email:'seller2@example.test',password,displayName:'Seller Two'}).expect(201);
  await pool.query("UPDATE users SET role='seller' WHERE id=$1",[anotherReg.body.user.id]);
  await pool.query('INSERT INTO stores (id,owner_id,name,market,description) VALUES ($1,$2,$3,$4,$5)',[randomUUID(),anotherReg.body.user.id,'Second Store','US','Test store']);
  const privateDraft=await buyer.post('/api/seller/listings').set('X-CSRF-Token',buyerCsrf).send(product).expect(201);
  await another.post(`/api/seller/listings/${privateDraft.body.listing.id}/publish`).set('X-CSRF-Token',anotherReg.body.csrfToken).expect(404);
  await request(app).get(`/api/listings/${privateDraft.body.listing.id}?market=UK`).expect(404);
  const customer=request.agent(app);
  const customerReg=await customer.post('/api/auth/register').send({email:'customer@example.test',password,displayName:'Customer'}).expect(201);
  const customerCsrf=customerReg.body.csrfToken;
  const requestBody={listingId:serviceId,market:'UK',requirements:'A tailored jacket with a relaxed fit.'};
  await customer.post('/api/quote-requests').set('X-CSRF-Token',customerCsrf).send({...requestBody,market:'US'}).expect(404);
  await customer.post('/api/quote-requests').set('X-CSRF-Token',customerCsrf).send({...requestBody,listingId:productId}).expect(404);
  await buyer.post('/api/quote-requests').set('X-CSRF-Token',buyerCsrf).send(requestBody).expect(404);
  const quoteRequest=await customer.post('/api/quote-requests').set('X-CSRF-Token',customerCsrf).send(requestBody).expect(201);
  const requestId=quoteRequest.body.request.id;
  assert.equal((await buyer.get('/api/seller/quote-requests').expect(200)).body.requests.length,1);
  assert.equal((await another.get('/api/seller/quote-requests').expect(200)).body.requests.length,0);
  await customer.get('/api/seller/quote-requests').expect(403);
  const quoteBody={scope:'Tailored jacket with one fitting.',priceMinor:20000,deliveryDays:21,revisions:1,expiresAt:new Date(Date.now()+86400000).toISOString()};
  await another.post(`/api/seller/quote-requests/${requestId}/quote`).set('X-CSRF-Token',anotherReg.body.csrfToken).send(quoteBody).expect(409);
  const quote=(await buyer.post(`/api/seller/quote-requests/${requestId}/quote`).set('X-CSRF-Token',buyerCsrf).send(quoteBody).expect(201)).body.quote;
  assert.equal(quote.currency,'GBP');
  await buyer.post(`/api/seller/quote-requests/${requestId}/quote`).set('X-CSRF-Token',buyerCsrf).send(quoteBody).expect(409);
  await another.post(`/api/quotes/${quote.id}/respond`).set('X-CSRF-Token',anotherReg.body.csrfToken).send({decision:'accepted'}).expect(409);
  assert.equal((await customer.get('/api/quote-requests/mine').expect(200)).body.requests[0].price_minor,20000);
  await customer.post(`/api/quotes/${quote.id}/respond`).set('X-CSRF-Token',customerCsrf).send({decision:'accepted'}).expect(200);
  await customer.post(`/api/quotes/${quote.id}/respond`).set('X-CSRF-Token',customerCsrf).send({decision:'declined'}).expect(409);
  assert.equal((await pool.query('SELECT status FROM quote_requests WHERE id=$1',[requestId])).rows[0].status,'accepted');
  const expiredRequest=(await customer.post('/api/quote-requests').set('X-CSRF-Token',customerCsrf).send(requestBody).expect(201)).body.request;
  const expiredQuote=(await buyer.post(`/api/seller/quote-requests/${expiredRequest.id}/quote`).set('X-CSRF-Token',buyerCsrf).send(quoteBody).expect(201)).body.quote;
  await pool.query("UPDATE quotes SET expires_at=now()-interval '1 second' WHERE id=$1",[expiredQuote.id]);
  await customer.post(`/api/quotes/${expiredQuote.id}/respond`).set('X-CSRF-Token',customerCsrf).send({decision:'accepted'}).expect(409);
  assert.equal((await pool.query('SELECT status FROM quote_requests WHERE id=$1',[expiredRequest.id])).rows[0].status,'quoted');
  assert.equal((await request(app).get(`/api/listings/${serviceId}?market=UK`).expect(200)).body.listing.requirements,undefined);
  const secondCustomer=request.agent(app);
  await secondCustomer.post('/api/auth/login').send({email:'customer@example.test',password}).expect(200);
  await customer.post('/api/auth/logout-all').set('X-CSRF-Token',customerCsrf).expect(204);
  await secondCustomer.get('/api/auth/me').expect(401);
  assert.equal((await pool.query('SELECT * FROM sessions WHERE user_id=$1',[customerReg.body.user.id])).rows.length,0);
  await buyer.get('/api/auth/me').expect(200);
  await buyer.post('/api/auth/logout').set('X-CSRF-Token',buyerCsrf).expect(204);
  assert.equal((await pool.query('SELECT * FROM sessions WHERE user_id=$1',[buyerId])).rows.length,0);
}

test('database and API workflow against embedded PostgreSQL', { timeout:60000 }, async () => {
  const db=new PGlite();
  try {
    for (const file of schemaPaths) await db.exec(await readFile(file,'utf8'));
    // PGlite uses one connection. This adapter exercises the same queries and transactions,
    // but cannot prove multi-connection locking or node-postgres transport behavior.
    const pool={query:(sql,args)=>db.query(sql,args),connect:async()=>({query:(sql,args)=>db.query(sql,args),release(){}})};
    await exerciseDatabase(pool);
  } finally { await db.close(); }
});

test('database and API workflow against a dedicated networked PostgreSQL database', { skip:!process.env.TEST_DATABASE_URL, timeout:60000 }, async () => {
  const schema=`kert_test_${randomUUID().replaceAll('-','')}`;
  const admin=new Pool({connectionString:process.env.TEST_DATABASE_URL});
  let pool;
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    // Schema identifier comes exclusively from a UUID generated above.
    pool=new Pool({connectionString:process.env.TEST_DATABASE_URL, options:`-c search_path=${schema}`});
    for (const file of schemaPaths) await pool.query(await readFile(file,'utf8'));
    await exerciseDatabase(pool, { concurrent:true });
  } finally {
    if (pool) await pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end();
  }
});
