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
    for(const file of ['001_foundation.sql','002_catalog.sql','003_quotes.sql','004_auth_rate_limits.sql','005_account_tokens.sql']) await db.exec(await readFile(`db/${file}`,'utf8'));
    const pool={query:(sql,args)=>db.query(sql,args),connect:async()=>({query:(sql,args)=>db.query(sql,args),release(){}})};
    const store=createStore(pool), sent=[];
    const app=createApp({store,origin:'http://localhost:3001',mailer:{sendAccountLink:async message=>sent.push(message)}});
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
