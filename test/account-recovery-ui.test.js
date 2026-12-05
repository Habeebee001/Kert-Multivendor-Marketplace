const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { JSDOM } = require('jsdom');
const wait=async()=>{for(let i=0;i<8;i++) await new Promise(resolve=>setImmediate(resolve));};
test('reset link is removed from address bar and submits only after user confirmation',async()=>{
  const token='x'.repeat(43), calls=[];
  const dom=new JSDOM(readFileSync('account.html','utf8'),{url:`https://preview.example/account.html#action=reset_password&token=${token}`,runScripts:'outside-only'});const w=dom.window;
  w.fetch=async(path,options={})=>{calls.push({path,options});return path==='/api/auth/me'?{status:401,ok:false,json:async()=>({error:'Authentication required'})}:{status:200,ok:true,json:async()=>({message:'Password updated. Sign in again.'})};};
  w.eval(readFileSync('account.js','utf8'));await wait();
  assert.equal(w.location.hash,'');assert.equal(w.document.querySelector('#link-action').hidden,false);
  assert.equal(calls.some(c=>c.path.includes('/confirm')),false);
  const form=w.document.querySelector('#link-form');form.elements.password.value='a new password long enough';form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await wait();
  const call=calls.find(c=>c.path==='/api/auth/password-reset/confirm');assert.equal(JSON.parse(call.options.body).token,token);
  assert.equal(w.document.querySelector('#signed-out').hidden,false);dom.window.close();
});
test('unverified account can request verification without loading restricted seller tools',async()=>{
  const dom=new JSDOM(readFileSync('account.html','utf8'),{url:'https://preview.example/account.html',runScripts:'outside-only'});const w=dom.window,calls=[];
  w.fetch=async(path,options={})=>{calls.push({path,options});let data={};if(path==='/api/auth/me')data={user:{displayName:'Test',role:'buyer',emailVerified:false,verificationRequired:true}};else if(path==='/api/auth/csrf')data={csrfToken:'token'};else if(path==='/api/auth/email-verification/request')data={message:'If verification is needed, a link will be sent.'};return {ok:true,status:200,json:async()=>data};};
  w.eval(readFileSync('account.js','utf8'));await wait();assert.equal(w.document.querySelector('#verification-guidance').hidden,false);assert.equal(w.document.querySelector('#application-area').hidden,true);assert.equal(calls.some(c=>c.path==='/api/seller-applications/me'),false);
  w.document.querySelector('#send-verification').click();await wait();const send=calls.find(c=>c.path==='/api/auth/email-verification/request');assert.equal(send.options.headers['X-CSRF-Token'],'token');dom.window.close();
});
