const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { PGlite } = require('@electric-sql/pglite');
const request = require('supertest');
const { createStore } = require('../server/store');
const { createApp } = require('../server/app');
const { createMailer } = require('../server/mailer');
const { digest } = require('../server/security');
const { randomUUID } = require('node:crypto');

test('verification and password recovery: expiration, single-use and session revocation', {timeout:60000}, async()=>{
  const db=new PGlite();
  try {
    for(const file of ['001_foundation.sql','002_catalog.sql','003_quotes.sql','004_auth_rate_limits.sql','005_account_tokens.sql','007_inventory_revision.sql']) await db.exec(await readFile(`db/${file}`,'utf8'));
    const pool={query:(sql,args)=>db.query(sql,args),connect:async()=>({query:(sql,args)=>db.query(sql,args),release(){}})};
    const store=createStore(pool), sent=[];
    const app=createApp({store,origin:'http://localhost:3001',mailer:{sendAccountLink:async message=>sent.push(message)},authLimitSecret:'test-secret-with-at-least-32-characters'});
    const first=request.agent(app),second=request.agent(app); const old='old password is long!', updated='new password is long!';
    const registered=(await first.post('/api/auth/register').send({email:'one@example.test',password:old,displayName:'One'}).expect(201)).body;
    await second.post('/api/auth/login').send({email:'one@example.test',password:old}).expect(200);
    await first.post('/api/auth/email-verification/request').expect(403);
    await first.post('/api/auth/email-verification/request').set('X-CSRF-Token',registered.csrfToken).expect(202);
    const verify=sent.at(-1).token;
    assert.equal((await db.query('SELECT token_hash FROM account_tokens')).rows[0].token_hash,digest(verify));
    await request(app).post('/api/auth/email-verification/confirm').send({token:verify}).expect(200);
    await request(app).post('/api/auth/email-verification/confirm').send({token:verify}).expect(400);
    assert.equal((await first.get('/api/auth/me').expect(200)).body.user.emailVerified,true);
    const noAccount=await request(app).post('/api/auth/password-reset/request').send({email:'absent@example.test'}).expect(202);
    const existing=await request(app).post('/api/auth/password-reset/request').send({email:'one@example.test'}).expect(202);
    assert.deepEqual(noAccount.body,existing.body);
    const reset=sent.at(-1).token;
    await request(app).post('/api/auth/password-reset/request').send({email:'one@example.test'}).expect(202);
    const secondToken=sent.at(-1).token;
    const oldHash=(await store.findUserByEmail('one@example.test')).password_hash;
    await request(app).post('/api/auth/password-reset/confirm').send({token:reset,password:updated}).expect(200);
    await request(app).post('/api/auth/password-reset/confirm').send({token:reset,password:updated}).expect(400);
    await request(app).post('/api/auth/password-reset/confirm').send({token:secondToken,password:updated}).expect(400);
    await first.get('/api/auth/me').expect(401); await second.get('/api/auth/me').expect(401);
    assert.equal(await store.createSession({tokenHash:'x',csrfHash:'y',userId:registered.user.id,expiresAt:new Date(Date.now()+60000),expectedPasswordHash:oldHash}),false);
    await request(app).post('/api/auth/login').send({email:'one@example.test',password:old}).expect(401);
    await request(app).post('/api/auth/login').send({email:'one@example.test',password:updated}).expect(200);
    const expired='a'.repeat(43);await store.issueAccountToken(registered.user.id,'reset_password',digest(expired),new Date(Date.now()-1000));
    await request(app).post('/api/auth/password-reset/confirm').send({token:expired,password:updated}).expect(400);
    await request(createApp({store,origin:'http://localhost:3001'})).post('/api/auth/password-reset/request').send({email:'one@example.test'}).expect(503);
  } finally { await db.close(); }
});

test('mailer uses configured origin and token fragment, never request host',async()=>{
  let sent;const mailer=createMailer({apiKey:'test',from:'Kert <test@example.test>',origin:'https://preview.example',fetchImpl:async(url,options)=>{sent={url,body:JSON.parse(options.body)};return {ok:true};}});
  await mailer.sendAccountLink({email:'user@example.test',purpose:'reset_password',token:'x'.repeat(43)});
  assert.equal(sent.url,'https://api.resend.com/emails');assert.match(sent.body.text,/https:\/\/preview\.example\/account\.html#action=reset_password&token=/);
  assert.equal(createMailer({origin:'https://preview.example'}),null);
});

test('verification gate preserves recovery, blocks marketplace and staff until verified; email throttling is shared', {timeout:60000}, async()=>{
  const db=new PGlite();
  try {
    for(const file of ['001_foundation.sql','002_catalog.sql','003_quotes.sql','004_auth_rate_limits.sql','005_account_tokens.sql','007_inventory_revision.sql']) await db.exec(await readFile(`db/${file}`,'utf8'));
    const pool={query:(sql,args)=>db.query(sql,args),connect:async()=>({query:(sql,args)=>db.query(sql,args),release(){}})};
    const store=createStore(pool),sent=[], mailer={sendAccountLink:async message=>sent.push(message)}, secret='a-secure-unique-secret-at-least-32-bytes';
    assert.throws(()=>createApp({store,origin:'http://localhost:3001',requireVerifiedEmail:true}),/configured mailer/);
    assert.throws(()=>createApp({store,origin:'http://localhost:3001',mailer,authLimitSecret:'short'}),/auth limit secret/);
    const config={store,origin:'http://localhost:3001',mailer,authLimitSecret:secret,requireVerifiedEmail:true};
    const a=createApp(config),b=createApp(config), buyer=request.agent(a);
    const created=(await buyer.post('/api/auth/register').send({email:'user@example.test',password:'secure long password!',displayName:'Test'}).expect(201)).body;
    assert.equal(created.user.verificationRequired,true);assert.equal(created.user.emailVerified,false);
    await buyer.get('/api/auth/me').expect(200);
    await buyer.get('/api/quote-requests/mine').expect(403);
    await buyer.post('/api/seller-applications').set('X-CSRF-Token',created.csrfToken).send({storeName:'Test',market:'US',description:'A clothing store'}).expect(403);
    await pool.query("UPDATE users SET role='administrator' WHERE id=$1",[created.user.id]);
    await buyer.get('/api/admin/seller-applications').expect(403);
    for(let i=0;i<4;i++) await buyer.post('/api/auth/email-verification/request').set('X-CSRF-Token',created.csrfToken).expect(202);
    assert.equal(sent.length,3);
    await request(b).post('/api/auth/email-verification/confirm').send({token:sent[0].token}).expect(200);
    assert.equal((await buyer.get('/api/auth/me')).body.user.emailVerified,true);
    await buyer.get('/api/admin/seller-applications').expect(200);
    for(let i=0;i<4;i++) await request(i%2?a:b).post('/api/auth/password-reset/request').send({email:i%2?'USER@example.test':'user@example.test'}).expect(202);
    assert.equal(sent.filter(x=>x.purpose==='reset_password').length,3);
    for(let i=0;i<4;i++) await request(i%2?a:b).post('/api/auth/password-reset/request').send({email:'missing@example.test'}).expect(202);
    const counterRows=(await pool.query('SELECT key_hash FROM auth_rate_limits')).rows;
    assert.ok(counterRows.length>2);assert.ok(counterRows.every(row=>/^[a-f0-9]{64}$/.test(row.key_hash)));
  } finally { await db.close(); }
});
