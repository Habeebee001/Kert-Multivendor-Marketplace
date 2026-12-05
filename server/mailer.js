// Transactional email adapters. Never log tokens, addresses, keys or provider responses.
function getMailConfig(env) {
  const provider=env.MAIL_PROVIDER || 'resend';
  const configured=Boolean(env.MAIL_PROVIDER || env.RESEND_API_KEY || env.BREVO_API_KEY || env.MAIL_FROM || env.BREVO_FROM_EMAIL || env.REQUIRE_VERIFIED_EMAIL === 'true');
  if (!configured) return null;
  if (!['resend','brevo'].includes(provider) || Buffer.byteLength(env.AUTH_LIMIT_SECRET || '', 'utf8') < 32) throw new Error('Account email configuration is incomplete');
  const apiKey=provider==='brevo' ? env.BREVO_API_KEY : env.RESEND_API_KEY;
  const from=provider==='brevo' ? env.BREVO_FROM_EMAIL : env.MAIL_FROM;
  if (!apiKey || !from || (provider==='brevo' && !/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(from))) throw new Error('Account email configuration is incomplete');
  return {provider,apiKey,from};
}
function createMailer({ provider='resend', apiKey, from, origin, fetchImpl = fetch }) {
  if (!apiKey || !from) return null;
  if (!['resend','brevo'].includes(provider)) throw new Error('Unsupported mail provider');
  return {
    async sendAccountLink({ email, purpose, token }) {
      const link = new URL('/account.html', origin);
      // A fragment is not sent in HTTP requests or referer headers.
      link.hash = new URLSearchParams({ action:purpose, token }).toString();
      const verification = purpose === 'verify_email';
      const subject=verification ? 'Verify your Kert email' : 'Reset your Kert password';
      const text=`${verification ? 'Verify your email' : 'Reset your password'} using this link:\n\n${link.href}\n\nThis link expires in ${verification ? '24 hours' : '30 minutes'} and can be used once. If you did not request this, ignore this message.`;
      const brevo=provider==='brevo';
      const response=await fetchImpl(brevo ? 'https://api.brevo.com/v3/smtp/email' : 'https://api.resend.com/emails', {
        method:'POST', headers:brevo ? {'api-key':apiKey,'Content-Type':'application/json'} : {Authorization:`Bearer ${apiKey}`,'Content-Type':'application/json'},
        body:JSON.stringify(brevo ? {sender:{email:from,name:'Kert'},to:[{email}],subject,textContent:text} : {from,to:[email],subject,text}),
        signal:AbortSignal.timeout(10000)
      });
      if (!response.ok) throw new Error('Email delivery failed');
    }
  };
}
module.exports = { createMailer,getMailConfig };
