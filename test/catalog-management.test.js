const { test }=require('node:test');
const assert=require('node:assert/strict');
const { readFile }=require('node:fs/promises');
const { randomUUID }=require('node:crypto');
const { PGlite }=require('@electric-sql/pglite');
const request=require('supertest');
const { createStore }=require('../server/store');
const { createApp }=require('../server/app');

test('catalog management, authorization, option editing, search and publication lifecycle', {timeout:60000}, async()=>{
  const db=new PGlite();
  try {
    for(const file of ['001_foundation.sql','002_catalog.sql','003_quotes.sql','004_auth_rate_limits.sql','005_account_tokens.sql','007_inventory_revision.sql']) await db.exec(await readFile(`db/${file}`,'utf8'));
    const pool={query:(sql,args)=>db.query(sql,args),connect:async()=>({query:(sql,args)=>db.query(sql,args),release(){}})};
    const app=createApp({store:createStore(pool),origin:'http://localhost:3001'});
    async function register(email,role,market) {
      const agent=request.agent(app), result=(await agent.post('/api/auth/register').send({email,password:'a secure password!',displayName:'Test'}).expect(201)).body;
      if(role==='seller') {await db.query("UPDATE users SET role='seller' WHERE id=$1",[result.user.id]);await db.query('INSERT INTO stores (id,owner_id,name,market,description) VALUES ($1,$2,$3,$4,$5)',[randomUUID(),result.user.id,`${market} Studio`,market,'Test shop']);}
      return {agent,csrf:result.csrfToken};
    }
    const seller=await register('seller@example.test','seller','US'), other=await register('other@example.test','seller','UK'), buyer=await register('buyer@example.test','buyer');
    const product={kind:'product',title:'Linen shirt',description:'A lovely linen shirt',category:'Clothing',variants:[{name:'Classic',size:'M',color:'Blue',priceMinor:2500,stock:3}]};
    const listing=(await seller.agent.post('/api/seller/listings').set('X-CSRF-Token',seller.csrf).send(product).expect(201)).body.listing;
    const path=`/api/seller/listings/${listing.id}`;
    const initial=(await seller.agent.get(path).expect(200)).body.listing; const variant=initial.variants[0];
    await other.agent.get(path).expect(404);
    await buyer.agent.post(`${path}/update`).set('X-CSRF-Token',buyer.csrf).send(product).expect(403);
    await seller.agent.post(`${path}/update`).send(product).expect(403);
    await other.agent.post(`${path}/update`).set('X-CSRF-Token',other.csrf).send(product).expect(404);
    await seller.agent.post(`${path}/update`).set('X-CSRF-Token',seller.csrf).send({title:'Updated linen shirt',description:'A new lovely linen shirt',category:'Essentials'}).expect(200);
    await other.agent.post(`${path}/options/${variant.id}`).set('X-CSRF-Token',other.csrf).send(product.variants[0] && {...product.variants[0],kind:'product',expectedRevision:variant.revision}).expect(404);
    await seller.agent.post(`${path}/options/${variant.id}`).set('X-CSRF-Token',seller.csrf).send({...product.variants[0],kind:'product',priceMinor:3000,stock:6,expectedRevision:variant.revision}).expect(200);
    await seller.agent.post(`${path}/options`).set('X-CSRF-Token',seller.csrf).send({...product.variants[0],kind:'product',name:'Large',size:'L',priceMinor:3500}).expect(201);
    assert.equal((await seller.agent.get(path)).body.listing.variants.length,2);
    await seller.agent.post(`${path}/publish`).set('X-CSRF-Token',seller.csrf).expect(200);
    let result=await request(app).get('/api/listings?market=US&q=UPDATED');assert.equal(result.body.listings.length,1);assert.equal(result.body.listings[0].starting_price_minor,3000);
    assert.equal((await request(app).get('/api/listings?market=UK&q=linen')).body.listings.length,0);
    assert.equal((await request(app).get('/api/listings?market=US&q=%25')).body.listings.length,0);
    await request(app).get('/api/listings?market=US&q='+('x'.repeat(101))).expect(400);
    await seller.agent.post(`${path}/unpublish`).set('X-CSRF-Token',seller.csrf).expect(200);
    await request(app).get(`/api/listings/${listing.id}?market=US`).expect(404);
    await seller.agent.post(`${path}/publish`).set('X-CSRF-Token',seller.csrf).expect(200);
    const service={kind:'service',title:'Custom jacket',description:'A tailored custom jacket',category:'Tailoring',packages:[{name:'Basic',description:'A complete jacket package',priceMinor:10000,deliveryDays:7,revisions:1}]};
    const svc=(await seller.agent.post('/api/seller/listings').set('X-CSRF-Token',seller.csrf).send(service).expect(201)).body.listing;
    const svcPath=`/api/seller/listings/${svc.id}`;const pkg=(await seller.agent.get(svcPath)).body.listing.packages[0];
    await seller.agent.post(`${svcPath}/options/${pkg.id}`).set('X-CSRF-Token',seller.csrf).send({...service.packages[0],kind:'service',deliveryDays:14}).expect(200);
    await seller.agent.post(`${svcPath}/options`).set('X-CSRF-Token',seller.csrf).send({...service.packages[0],kind:'service',name:'Premium'}).expect(201);
    await seller.agent.post(`${svcPath}/publish`).set('X-CSRF-Token',seller.csrf).expect(200);
    const quote=(await buyer.agent.post('/api/quote-requests').set('X-CSRF-Token',buyer.csrf).send({listingId:svc.id,market:'US',requirements:'A custom jacket please'}).expect(201)).body.request;
    await seller.agent.post(`${svcPath}/unpublish`).set('X-CSRF-Token',seller.csrf).expect(200);
    await buyer.agent.post('/api/quote-requests').set('X-CSRF-Token',buyer.csrf).send({listingId:svc.id,market:'US',requirements:'Another custom jacket'}).expect(404);
    assert.equal((await buyer.agent.get('/api/quote-requests/mine')).body.requests[0].id,quote.id);
  } finally { await db.close(); }
});
