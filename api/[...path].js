// Vercel serverless entry point. The API is disabled unless a preview is explicitly
// enabled and configured; the current backend has not passed production hardening.
const { Pool } = require('pg');
const { createApp } = require('../server/app');
const { createMailer, getMailConfig } = require('../server/mailer');
const { createStore } = require('../server/store');
let app;
let pool;
module.exports = async (req, res) => {
  if (process.env.VERCEL_ENV !== 'preview' || process.env.ENABLE_PREVIEW_API !== 'true') {
    return res.status(503).json({ error: 'The account service is not available in this environment.' });
  }
  if (!process.env.DATABASE_URL || !process.env.APP_ORIGIN) {
    return res.status(503).json({ error: 'The account service has not been configured.' });
  }
  let mailConfig;
  try { mailConfig=getMailConfig(process.env); } catch { return res.status(503).json({ error: 'The account service has not been configured.' }); }
  if (!app) {
    let origin;
    try { origin = new URL(process.env.APP_ORIGIN); } catch { return res.status(503).json({ error: 'The account service has not been configured.' }); }
    if (origin.protocol !== 'https:' || origin.origin !== process.env.APP_ORIGIN) return res.status(503).json({ error: 'The account service has not been configured.' });
    // Keep each warm instance small; total connections still scale with concurrent instances.
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2, idleTimeoutMillis: 10000, connectionTimeoutMillis: 5000, options: '-c search_path=kert_preview_4df54135' });
    app = createApp({ store: createStore(pool), origin: origin.origin, mailer:mailConfig ? createMailer({...mailConfig,origin:origin.origin}) : null, secureCookies: true, trustProxy: true, enableTestOrders:true, requireVerifiedEmail:process.env.REQUIRE_VERIFIED_EMAIL === 'true', authLimitSecret:process.env.AUTH_LIMIT_SECRET || '' });
  }
  return app(req, res);
};
