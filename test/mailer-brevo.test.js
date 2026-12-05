const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createMailer,getMailConfig}=require('../server/mailer');

test('Brevo sends account links with sender, recipient and API key in the documented format',async()=>{
  let sent;
  const mailer=createMailer({provider:'brevo',apiKey:'example-key',from:'sender@example.test',origin:'https://preview.example',fetchImpl:async(url,options)=>{sent={url,options,body:JSON.parse(options.body)};return {ok:true};}});
  await mailer.sendAccountLink({email:'buyer@example.test',purpose:'verify_email',token:'x'.repeat(43)});
  assert.equal(sent.url,'https://api.brevo.com/v3/smtp/email');
  assert.equal(sent.options.headers['api-key'],'example-key');
  assert.deepEqual(sent.body.sender,{email:'sender@example.test',name:'Kert'});
  assert.deepEqual(sent.body.to,[{email:'buyer@example.test'}]);
  assert.match(sent.body.textContent,/https:\/\/preview\.example\/account\.html#action=verify_email&token=/);
  const failed=createMailer({provider:'brevo',apiKey:'example-key',from:'sender@example.test',origin:'https://preview.example',fetchImpl:async()=>({ok:false})});
  await assert.rejects(failed.sendAccountLink({email:'buyer@example.test',purpose:'verify_email',token:'token'}),/Email delivery failed/);
});

test('provider configuration fails closed and does not use Resend credentials for Brevo',()=>{
  const secret='x'.repeat(32);
  assert.equal(getMailConfig({}),null);
  assert.equal(getMailConfig({RESEND_API_KEY:'key',MAIL_FROM:'test@example.test',AUTH_LIMIT_SECRET:secret}).provider,'resend');
  assert.throws(()=>getMailConfig({MAIL_PROVIDER:'brevo',RESEND_API_KEY:'key',MAIL_FROM:'test@example.test',AUTH_LIMIT_SECRET:secret}),/incomplete/);
  assert.throws(()=>getMailConfig({MAIL_PROVIDER:'brevo',BREVO_API_KEY:'key',BREVO_FROM_EMAIL:'Name <test@example.test>',AUTH_LIMIT_SECRET:secret}),/incomplete/);
  assert.throws(()=>getMailConfig({MAIL_PROVIDER:'unknown',AUTH_LIMIT_SECRET:secret}),/incomplete/);
  assert.equal(getMailConfig({MAIL_PROVIDER:'brevo',BREVO_API_KEY:'key',BREVO_FROM_EMAIL:'test@example.test',AUTH_LIMIT_SECRET:secret}).provider,'brevo');
});
