const { test } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { randomUUID } = require('node:crypto');
const { createApp } = require('../server/app');
const { hashPassword, verifyPassword } = require('../server/security');
function memoryStore() {
  const users=[], sessions=new Map(), applications=[], limits=new Map();
  return {
    users,
    async incrementAuthLimit(key, windowMs) { const existing=limits.get(key); const current=existing && existing.expires_at>Date.now() ? existing : {hits:0,expires_at:new Date(Date.now()+windowMs)}; current.hits++; limits.set(key,current); return current; },
    async createUser({email,passwordHash,displayName}) { if (users.some(u=>u.email===email)) throw Object.assign(new Error('duplicate'),{code:'23505'}); const u={id:randomUUID(),email,password_hash:passwordHash,display_name:displayName,role:'buyer'};users.push(u);return u; },
    async findUserByEmail(email) { return users.find(u=>u.email===email); },
    async createSession({tokenHash,csrfHash,userId,expiresAt}) { sessions.set(tokenHash,{csrfHash,userId,expiresAt}); },
    async findSession(hash) { const s=sessions.get(hash),u=s && users.find(u=>u.id===s.userId); return u && s.expiresAt>Date.now() ? {...u,csrf_hash:s.csrfHash} : null; },
    async updateCsrf(hash,csrfHash) { sessions.get(hash).csrfHash=csrfHash; },
    async deleteSession(hash) { sessions.delete(hash); },
    async deleteAllSessions(userId) { for (const [key,session] of sessions) if (session.userId===userId) sessions.delete(key); },
    async createApplication(id,input) { if(applications.some(a=>a.user_id===id)) throw Object.assign(new Error('duplicate'),{code:'23505'});const a={id:randomUUID(),user_id:id,store_name:input.storeName,market:input.market,description:input.description,status:'pending'};applications.push(a);return a; },
    async getApplication(id) { return applications.find(a=>a.user_id===id); },
    async listApplications() { return applications.filter(a=>a.status==='pending'); },
    async decideApplication(id,actorId,decision,reason) { const a=applications.find(a=>a.id===id && a.status==='pending');if (!a) return null;a.status=decision;a.decision_reason=reason;if(decision==='approved') users.find(u=>u.id===a.user_id).role='seller';return {id,status:decision}; }
  };
}
const details={email:'buyer@example.com',password:'a long passphrase!',displayName:'Buyer'};
test('password hashing uses a salt and validates passwords', async () => {
  const a=await hashPassword(details.password),b=await hashPassword(details.password);
  assert.notEqual(a,b); assert.equal(await verifyPassword(details.password,a),true); assert.equal(await verifyPassword('incorrect password',a),false);
});
test('authentication, CSRF, permissions, application review and logout', async () => {
  const store=memoryStore(), app=createApp({store,origin:'http://localhost:3000'}), buyer=request.agent(app), admin=request.agent(app);
  const registration=await buyer.post('/api/auth/register').send({...details,role:'superadmin'}).expect(201);
  assert.equal(registration.body.user.role,'buyer'); assert.equal('password_hash' in registration.body.user,false);
  assert.match(registration.headers['set-cookie'][0],/HttpOnly/); assert.match(registration.headers['set-cookie'][0],/SameSite=Strict/);
  const csrf=registration.body.csrfToken;
  await buyer.post('/api/seller-applications').send({}).expect(403);
  await buyer.post('/api/seller-applications').set('Origin','https://evil.example').set('X-CSRF-Token',csrf).send({}).expect(403);
  await buyer.get('/api/admin/seller-applications').expect(403);
  const application=await buyer.post('/api/seller-applications').set('X-CSRF-Token',csrf).send({storeName:'My Shop',market:'US',description:'Clothes made with care.'}).expect(201);
  await buyer.post('/api/seller-applications').set('X-CSRF-Token',csrf).send({storeName:'My Shop',market:'US',description:'Clothes made with care.'}).expect(409);
  const adminUser=await store.createUser({email:'admin@example.com',displayName:'Admin',passwordHash:await hashPassword(details.password)}); adminUser.role='administrator';
  const login=await admin.post('/api/auth/login').send({email:'admin@example.com',password:details.password}).expect(200);
  await admin.get('/api/admin/seller-applications').expect(200);
  await admin.post(`/api/admin/seller-applications/${application.body.application.id}/decision`).set('X-CSRF-Token',login.body.csrfToken).send({decision:'approved',reason:'Reviewed'}).expect(200);
  assert.equal((await buyer.get('/api/auth/me').expect(200)).body.user.role,'seller');
  await admin.post(`/api/admin/seller-applications/${application.body.application.id}/decision`).set('X-CSRF-Token',login.body.csrfToken).send({decision:'approved',reason:'Reviewed'}).expect(409);
  const rotated=(await buyer.get('/api/auth/csrf').expect(200)).body.csrfToken;
  await buyer.post('/api/auth/logout').set('X-CSRF-Token',csrf).expect(403);
  await buyer.post('/api/auth/logout').set('X-CSRF-Token',rotated).expect(204);
  await buyer.get('/api/auth/me').expect(401);
});
test('rejects bad credentials and invalid input',async()=>{
  const app=createApp({store:memoryStore(),origin:'http://localhost:3000'});
  await request(app).post('/api/auth/register').send({...details,password:'short'}).expect(400);
  await request(app).post('/api/auth/login').send(details).expect(401);
  await request(app).post('/api/auth/register').set('Content-Type','application/json').send('{').expect(400);
});

test('authentication rate limit is shared across app instances and fails closed', async () => {
  const store=memoryStore(), one=createApp({store,origin:'http://localhost:3000'}), two=createApp({store,origin:'http://localhost:3000'});
  for(let i=0;i<20;i++) await request(i % 2 ? one : two).post('/api/auth/login').send({}).expect(400);
  await request(two).post('/api/auth/register').send(details).expect(429);
  store.incrementAuthLimit=async () => { throw new Error('database unavailable'); };
  await request(one).post('/api/auth/login').send(details).expect(500);
});

test('sign out all devices requires CSRF and revokes only the caller sessions', async () => {
  const app=createApp({store:memoryStore(),origin:'http://localhost:3000'});
  const first=request.agent(app),second=request.agent(app),other=request.agent(app);
  const registered=await first.post('/api/auth/register').send(details).expect(201);
  await second.post('/api/auth/login').send({email:details.email,password:details.password}).expect(200);
  await other.post('/api/auth/register').send({...details,email:'other@example.com'}).expect(201);
  await first.post('/api/auth/logout-all').expect(403);
  await second.get('/api/auth/me').expect(200);
  await first.post('/api/auth/logout-all').set('X-CSRF-Token',registered.body.csrfToken).expect(204);
  await first.get('/api/auth/me').expect(401);
  await second.get('/api/auth/me').expect(401);
  await other.get('/api/auth/me').expect(200);
});
