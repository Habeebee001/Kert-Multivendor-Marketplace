const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { JSDOM } = require('jsdom');
const html = readFileSync('marketplace.html','utf8');
const script = readFileSync('marketplace.js','utf8');
const wait = async () => { for(let i=0;i<8;i++) await new Promise(resolve=>setImmediate(resolve)); };
function setup(role) {
  const dom=new JSDOM(html,{url:'https://preview.example/marketplace.html',runScripts:'outside-only'});
  const calls=[]; const w=dom.window; w.confirm=()=>true; w.HTMLElement.prototype.scrollIntoView=()=>{};
  w.fetch=async (path,options={})=>{
    calls.push({path,options});
    let data;
    if(path==='/api/auth/me') data={user:{displayName:'Test',role}};
    else if(path==='/api/auth/csrf') data={csrfToken:'csrf-test'};
    else if(path.startsWith('/api/listings?')) data={listings:[{id:'listing-id',kind:'service',title:'<img src=x onerror=alert(1)>',category:'Tailoring',store_name:'Store',currency:'USD',starting_price_minor:2500}]};
    else if(path.startsWith('/api/listings/listing-id?')) data={listing:{id:'listing-id',kind:'service',title:'Tailoring',description:'A service description',store_name:'Store',market:'US',currency:'USD',packages:[{name:'Basic',description:'A package description',price_minor:2500,delivery_days:7,revisions:1}]}};
    else if(path==='/api/quote-requests/mine') data={requests:[]};
    else if(path==='/api/test-orders/mine' || path==='/api/seller/test-orders') data={orders:[]};
    else if(path==='/api/seller/listings/draft-id' && options.method==='GET') data={listing:{id:'draft-id',kind:'product',title:'My draft',category:'Clothing',description:'A description of my listing',status:'draft',market:'US',variants:[{id:'variant-id',name:'Classic',size:'M',color:'Blue',price_minor:2500,stock:2}]}};
    else if(path==='/api/seller/listings' && options.method==='GET') data={listings:[{id:'draft-id',title:'My draft',kind:'product',market:'US',status:'draft'}]};
    else if(path==='/api/seller/quote-requests' && options.method==='GET') data={requests:[{id:'request-id',title:'Tailoring',market:'US',status:'open',requirements:'Make a jacket'}]};
    else data={};
    return {ok:true,status:200,json:async()=>data};
  };
  w.eval(script); return {dom,w,calls};
}
test('seller workspace renders safe listing text and can publish and quote',async()=>{
  const {dom,w,calls}=setup('seller'); await wait(); const d=w.document;
  assert.equal(d.querySelector('#seller-content').hidden,false);
  assert.equal(d.querySelector('#listings img'),null);
  assert.match(d.querySelector('#listings').textContent,/<img/);
  assert.equal(d.querySelector('#previous').disabled,true); assert.equal(d.querySelector('#next').disabled,true);
  d.querySelector('#seller-listings button').click(); await wait();
  const publish=calls.find(c=>c.path==='/api/seller/listings/draft-id/publish'); assert.equal(publish.options.headers['X-CSRF-Token'],'csrf-test');
  const form=d.querySelector('#seller-quotes form'); assert.ok(form);
  form.elements.scope.value='A custom jacket';form.elements.priceMinor.value='2500';
  form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true})); await wait();
  const quote=calls.find(c=>c.path==='/api/seller/quote-requests/request-id/quote'); assert.equal(JSON.parse(quote.options.body).priceMinor,2500);assert.equal(quote.options.headers['X-CSRF-Token'],'csrf-test');
  dom.window.close();
});
test('buyer can request a custom quote from a listing',async()=>{
  const {dom,w,calls}=setup('buyer');await wait(); const d=w.document;
  d.querySelector('#listings button').click();await wait();
  const form=d.querySelector('#detail form'); assert.ok(form);form.elements.requirements.value='A simple tailored jacket';
  form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await wait();
  const request=calls.find(c=>c.path==='/api/quote-requests');assert.equal(JSON.parse(request.options.body).market,'US');assert.equal(request.options.headers['X-CSRF-Token'],'csrf-test');
  dom.window.close();
});

test('seller can edit listing and add a variant, and search uses the API',async()=>{
  const {dom,w,calls}=setup('seller');await wait();const d=w.document;
  [...d.querySelectorAll('#seller-listings button')].find(b=>b.textContent==='Manage listing').click();await wait();
  const listingForm=d.querySelector('.listing-edit > form');assert.ok(listingForm);listingForm.elements.title.value='Updated title';
  listingForm.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await wait();
  const updated=calls.find(c=>c.path==='/api/seller/listings/draft-id/update');assert.equal(JSON.parse(updated.options.body).title,'Updated title');
  [...d.querySelectorAll('#seller-listings button')].find(b=>b.textContent==='Manage listing').click();await wait();
  const form=d.querySelector('.listing-edit details form');form.elements.name.value='Large';form.elements.size.value='L';form.elements.color.value='Red';form.elements.priceMinor.value='3400';
  form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await wait();
  const added=calls.find(c=>c.path==='/api/seller/listings/draft-id/options');assert.equal(JSON.parse(added.options.body).size,'L');
  d.querySelector('#search-query').value='linen & silk';d.querySelector('#browse-search').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await wait();
  assert.ok(calls.some(c=>c.path.includes('q=linen+%26+silk')));dom.window.close();
});

test('product test order requires explicit country and sends an idempotency key',async()=>{
  const dom=new JSDOM(html,{url:'https://preview.example/marketplace.html',runScripts:'outside-only'});const w=dom.window,calls=[];w.confirm=()=>true;w.HTMLElement.prototype.scrollIntoView=()=>{};
  w.fetch=async(path,options={})=>{calls.push({path,options});let data={};
    if(path==='/api/auth/me') data={user:{displayName:'Buyer',role:'buyer'}};
    else if(path==='/api/auth/csrf') data={csrfToken:'csrf-test'};
    else if(path.startsWith('/api/listings?')) data={listings:[{id:'product-id',kind:'product',title:'Shirt',category:'Clothing',store_name:'Store',currency:'USD',starting_price_minor:2500}]};
    else if(path.startsWith('/api/listings/product-id?')) data={listing:{id:'product-id',kind:'product',title:'Shirt',description:'A nice shirt',store_name:'Store',market:'US',currency:'USD',variants:[{id:'variant-id',name:'Classic',size:'M',color:'Blue',price_minor:2500,stock:2}]}};
    else if(path==='/api/quote-requests/mine') data={requests:[]};
    else if(path==='/api/test-orders/mine') data={orders:[]};
    return {ok:true,status:200,json:async()=>data};};
  w.eval(script);await wait();w.document.querySelector('#listings button').click();await wait();
  const form=w.document.querySelector('#detail form');assert.equal(form.elements.country.value,'');form.elements.country.value='US';form.elements.variant.value='variant-id';form.elements.quantity.value='2';
  form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await wait();
  const sent=calls.find(c=>c.path==='/api/test-orders');const body=JSON.parse(sent.options.body);assert.equal(body.kind,'product');assert.equal(body.country,'US');assert.equal(body.quantity,2);assert.match(body.requestKey,/^[0-9a-f-]{36}$/);assert.equal(sent.options.headers['X-CSRF-Token'],'csrf-test');dom.window.close();
});
test('unverified seller sees verification guidance instead of restricted tools',async()=>{
  const dom=new JSDOM(html,{url:'https://preview.example/marketplace.html',runScripts:'outside-only'});const w=dom.window,calls=[];w.HTMLElement.prototype.scrollIntoView=()=>{};
  w.fetch=async(path,options={})=>{calls.push({path,options});let data={};if(path==='/api/auth/me')data={user:{displayName:'Seller',role:'seller',emailVerified:false,verificationRequired:true}};else if(path==='/api/auth/csrf')data={csrfToken:'csrf-test'};else if(path.startsWith('/api/listings?'))data={listings:[]};return {ok:true,status:200,json:async()=>data};};
  w.eval(script);await wait();assert.equal(w.document.querySelector('#seller-content').hidden,true);assert.match(w.document.querySelector('#identity').textContent,/verification required/i);assert.equal(calls.some(c=>c.path==='/api/seller/listings'),false);dom.window.close();
});
