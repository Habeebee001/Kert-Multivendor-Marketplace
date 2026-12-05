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
