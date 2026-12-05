// Transactional email adapter. Never include tokens, addresses or provider responses in logs.
function createMailer({ apiKey, from, origin, fetchImpl = fetch }) {
  if (!apiKey || !from) return null;
  return {
    async sendAccountLink({ email, purpose, token }) {
      const link = new URL('/account.html', origin);
      // A fragment is not sent in HTTP requests or referer headers.
      link.hash = new URLSearchParams({ action:purpose, token }).toString();
      const verification = purpose === 'verify_email';
      const response = await fetchImpl('https://api.resend.com/emails', {
        method:'POST', headers:{ Authorization:`Bearer ${apiKey}`, 'Content-Type':'application/json' },
        body:JSON.stringify({from, to:[email], subject:verification ? 'Verify your Kert email' : 'Reset your Kert password', text:`${verification ? 'Verify your email' : 'Reset your password'} using this link:\n\n${link.href}\n\nThis link expires in ${verification ? '24 hours' : '30 minutes'} and can be used once. If you did not request this, ignore this message.`}),
        signal:AbortSignal.timeout(10000)
      });
      if (!response.ok) throw new Error('Email delivery failed');
    }
  };
}
module.exports = { createMailer };
