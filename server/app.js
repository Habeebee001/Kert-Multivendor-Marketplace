const express = require('express');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const { AuthRateLimitStore } = require('./rate-limit-store');
const { token, digest, hashPassword, verifyPassword, equalHash } = require('./security');
const { randomBytes, createHmac } = require('node:crypto');
const DUMMY_HASH = `scrypt:${randomBytes(16).toString('hex')}:${randomBytes(64).toString('hex')}`;
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const safeUser = user => ({ id: user.id, email: user.email, displayName: user.display_name, role: user.role, emailVerified:!!user.email_verified_at });
const text = (value, min, max) => typeof value === 'string' && value.trim().length >= min && value.trim().length <= max;
const validPassword = p => typeof p === 'string' && p.length >= 12 && Buffer.byteLength(p, 'utf8') <= 128;
const validEmail = e => typeof e === 'string' && e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
function createApp({ store, origin, secureCookies = false, trustProxy = false, mailer = null, enableTestOrders = false, requireVerifiedEmail = false, authLimitSecret = '' }) {
  if ((mailer || requireVerifiedEmail) && (!mailer || typeof authLimitSecret !== 'string' || Buffer.byteLength(authLimitSecret, 'utf8') < 32)) throw new Error('Account email requires a configured mailer and an auth limit secret of at least 32 bytes');
  const app = express();
  // Vercel terminates TLS at its proxy; use the final forwarded hop for client IPs.
  if (trustProxy) app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(express.json({ limit: '16kb' }));
  app.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  // Reject cross-origin browser writes, including login CSRF. Non-browser API clients may omit Origin.
  app.use((req, res, next) => {
    if (req.get('origin') && req.get('origin') !== origin) return res.status(403).json({ error: 'Origin not allowed' });
    if (req.get('origin') === origin) { res.set('Access-Control-Allow-Origin', origin); res.set('Access-Control-Allow-Credentials', 'true'); res.vary('Origin'); }
    if (req.method === 'OPTIONS') { res.set('Access-Control-Allow-Methods', 'GET,POST,OPTIONS'); res.set('Access-Control-Allow-Headers', 'Content-Type,X-CSRF-Token'); return res.sendStatus(204); }
    next();
  });
  const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false, store: new AuthRateLimitStore(store), passOnStoreError: false });
  const cookieOptions = { httpOnly: true, secure: secureCookies, sameSite: 'strict', path: '/', maxAge: SESSION_MS };
  const asyncRoute = fn => (req,res,next) => Promise.resolve(fn(req,res,next)).catch(next);
  const sessionToken = req => {
    const raw = (req.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith('kert_session='));
    const value = raw ? raw.slice('kert_session='.length) : '';
    return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
  };
  const auth = asyncRoute(async (req,res,next) => {
    const raw = sessionToken(req);
    const session = raw && await store.findSession(digest(raw));
    if (!session) return res.status(401).json({ error: 'Authentication required' });
    req.session = session; req.sessionHash = digest(raw);
    // Auth/session and recovery endpoints remain usable to complete verification or sign out.
    if (requireVerifiedEmail && !session.email_verified_at && !req.path.startsWith('/api/auth/')) return res.status(403).json({error:'Verify your email before using marketplace features',code:'EMAIL_VERIFICATION_REQUIRED'});
    next();
  });
  const csrf = (req,res,next) => {
    const supplied = req.get('X-CSRF-Token');
    if (!supplied || !equalHash(digest(supplied), req.session.csrf_hash)) return res.status(403).json({ error: 'Invalid CSRF token' });
    next();
  };
  const staff = (req,res,next) => ['administrator','superadmin'].includes(req.session.role) ? next() : res.status(403).json({ error: 'Insufficient permissions' });
  async function startSession(res, user, expectedPasswordHash) {
    const raw = token(), csrfToken = token();
    const created = await store.createSession({ tokenHash:digest(raw), csrfHash:digest(csrfToken), userId:user.id, expiresAt:new Date(Date.now()+SESSION_MS), expectedPasswordHash });
    if (created === false) return null;
    res.cookie('kert_session', raw, cookieOptions);
    return { user:{...safeUser(user),verificationRequired:requireVerifiedEmail}, csrfToken };
  }
  app.get('/api/health', (req,res) => res.json({ status:'ok' }));
  app.post('/api/auth/register', limiter, asyncRoute(async (req,res) => {
    const { email, password, displayName } = req.body || {};
    if (!validEmail(email) || !validPassword(password) || !text(displayName, 1, 80)) return res.status(400).json({ error:'Invalid account details. Password must be 12–128 bytes.' });
    try {
      const user = await store.createUser({ email:email.trim().toLowerCase(), passwordHash:await hashPassword(password), displayName:displayName.trim() });
      res.status(201).json(await startSession(res, user));
    } catch (error) {
      if (error.code === '23505') return res.status(409).json({ error:'Unable to create account with these details' });
      throw error;
    }
  }));
  app.post('/api/auth/login', limiter, asyncRoute(async (req,res) => {
    const { email, password } = req.body || {};
    if (!validEmail(email) || !validPassword(password)) return res.status(400).json({ error:'Invalid credentials' });
    const user = await store.findUserByEmail(email.trim().toLowerCase());
    const ok = await verifyPassword(password, user?.password_hash || DUMMY_HASH);
    if (!ok || !user) return res.status(401).json({ error:'Invalid credentials' });
    const session=await startSession(res, user, user.password_hash);
    if (!session) return res.status(401).json({ error:'Invalid credentials' });
    res.json(session);
  }));
  // Address buckets use an HMAC so database readers cannot cheaply reverse common emails.
  // Consume the same bucket for existing and non-existing addresses. Generic success on
  // throttling avoids turning the limiter into an account-existence oracle.
  async function maySendEmail(email,purpose) {
    const key=createHmac('sha256',authLimitSecret).update(`account-email:${purpose}:${email}`).digest('hex');
    const result=await store.incrementAuthLimit(key,15*60*1000);
    return result.hits <= 3;
  }
  // Generic responses prevent direct account enumeration; provider failures do not reveal account existence.
  async function sendLink(user, purpose) {
    const raw=token(), lifetime=purpose==='verify_email' ? 24*60*60*1000 : 30*60*1000;
    await store.issueAccountToken(user.id,purpose,digest(raw),new Date(Date.now()+lifetime));
    try { await mailer.sendAccountLink({email:user.email,purpose,token:raw}); }
    catch { console.error('Account email delivery failed'); }
  }
  app.post('/api/auth/password-reset/request', limiter, asyncRoute(async (req,res) => {
    if (!mailer) return res.status(503).json({error:'Email delivery is not configured'});
    const email=req.body?.email;
    if (!validEmail(email)) return res.status(400).json({error:'Enter a valid email address'});
    const normalized=email.trim().toLowerCase();
    const allowed=await maySendEmail(normalized,'reset_password');
    const user=allowed && await store.findUserByEmail(normalized);
    if (user) await sendLink(user,'reset_password');
    res.status(202).json({message:'If the account exists, a reset link will be sent.'});
  }));
  app.post('/api/auth/password-reset/confirm', limiter, asyncRoute(async (req,res) => {
    const {token:raw,password}=req.body || {};
    if (!/^[A-Za-z0-9_-]{43}$/.test(raw || '') || !validPassword(password)) return res.status(400).json({error:'Invalid link or password'});
    const success=await store.consumeAccountToken(digest(raw),'reset_password',await hashPassword(password));
    if (!success) return res.status(400).json({error:'Link is invalid or expired'});
    res.clearCookie('kert_session', { ...cookieOptions, maxAge:undefined });
    res.json({message:'Password updated. Sign in again.'});
  }));
  app.post('/api/auth/email-verification/request', limiter, auth, csrf, asyncRoute(async (req,res) => {
    if (!mailer) return res.status(503).json({error:'Email delivery is not configured'});
    const allowed=await maySendEmail(req.session.email,'verify_email');
    if (allowed && !req.session.email_verified_at) await sendLink(req.session,'verify_email');
    res.status(202).json({message:'If verification is needed, a link will be sent.'});
  }));
  app.post('/api/auth/email-verification/confirm', limiter, asyncRoute(async (req,res) => {
    const raw=req.body?.token;
    if (!/^[A-Za-z0-9_-]{43}$/.test(raw || '') || !await store.consumeAccountToken(digest(raw),'verify_email')) return res.status(400).json({error:'Link is invalid or expired'});
    res.json({message:'Email verified.'});
  }));
  app.get('/api/auth/me', auth, (req,res) => res.json({ user:{...safeUser(req.session),verificationRequired:requireVerifiedEmail} }));
  // Browsers enforce same-origin reads; cross-origin access is not granted. Rotate on reload.
  app.get('/api/auth/csrf', auth, asyncRoute(async (req,res) => {
    const csrfToken = token();
    await store.updateCsrf(req.sessionHash, digest(csrfToken));
    res.set('Cache-Control', 'no-store').json({ csrfToken });
  }));
  app.post('/api/auth/logout', auth, csrf, asyncRoute(async (req,res) => {
    await store.deleteSession(req.sessionHash); res.clearCookie('kert_session', { ...cookieOptions, maxAge:undefined }); res.sendStatus(204);
  }));
  // Explicitly revoke all devices; the current session is revoked too.
  app.post('/api/auth/logout-all', auth, csrf, asyncRoute(async (req,res) => {
    await store.deleteAllSessions(req.session.id);
    res.clearCookie('kert_session', { ...cookieOptions, maxAge:undefined });
    res.sendStatus(204);
  }));
  app.post('/api/seller-applications', auth, csrf, asyncRoute(async (req,res) => {
    if (req.session.role !== 'buyer') return res.status(403).json({ error:'Only buyers may apply' });
    const { storeName, market, description } = req.body || {};
    if (!text(storeName,2,80) || !['US','UK'].includes(market) || !text(description,10,2000)) return res.status(400).json({ error:'Invalid application details' });
    try { res.status(201).json({ application:await store.createApplication(req.session.id, { storeName:storeName.trim(), market, description:description.trim() }) }); }
    catch (error) { if (error.code === '23505') return res.status(409).json({ error:'An application already exists for this account' }); throw error; }
  }));
  app.get('/api/seller-applications/me', auth, asyncRoute(async (req,res) => res.json({ application:(await store.getApplication(req.session.id)) || null })));
  app.get('/api/admin/seller-applications', auth, staff, asyncRoute(async (req,res) => res.json({ applications:await store.listApplications() })));
  app.post('/api/admin/seller-applications/:id/decision', auth, csrf, staff, asyncRoute(async (req,res) => {
    const { decision, reason } = req.body || {};
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.params.id) || !['approved','rejected'].includes(decision) || !text(reason,3,500)) return res.status(400).json({ error:'Invalid decision' });
    const result = await store.decideApplication(req.params.id, req.session.id, decision, reason.trim());
    if (!result) return res.status(409).json({ error:'Application is not pending or is unavailable' });
    res.json({ application:result });
  }));
  const seller = (req,res,next) => req.session.role === 'seller' ? next() : res.status(403).json({ error:'Seller access required' });
  const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
  const whole = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
  // Only a superadmin can grant or revoke administrator access. Never promote sellers
  // or other superadmins; seller access is tied to a separately managed store.
  app.post('/api/superadmin/administrators/:id/role', auth, csrf, asyncRoute(async (req,res) => {
    if (req.session.role !== 'superadmin') return res.status(403).json({ error:'Superadmin access required' });
    const { role, reason } = req.body || {};
    if (!uuid(req.params.id) || !['buyer','administrator'].includes(role) || !text(reason,3,500)) return res.status(400).json({ error:'Invalid role change' });
    const user = await store.setAdministrator(req.session.id,req.params.id,role,reason.trim());
    if (!user) return res.status(409).json({ error:'Role change is not permitted or user is unavailable' });
    res.json({ user });
  }));

  app.post('/api/seller/listings', auth, csrf, seller, asyncRoute(async (req,res) => {
    const { kind, title, description, category, variants, packages } = req.body || {};
    if (!['product','service'].includes(kind) || !text(title,3,120) || !text(description,10,2000) || !text(category,2,80)) return res.status(400).json({ error:'Invalid listing details' });
    const common = { kind,title:title.trim(),description:description.trim(),category:category.trim() };
    let input;
    if (kind === 'product') {
      if (!Array.isArray(variants) || variants.length < 1 || variants.length > 50 || variants.some(v => !v || !text(v.name,1,80) || !text(v.size,1,40) || !text(v.color,1,40) || !whole(v.priceMinor,0,100000000) || !whole(v.stock,0,1000000))) return res.status(400).json({ error:'Invalid product variants' });
      input = { ...common, variants:variants.map(v => ({name:v.name.trim(),size:v.size.trim(),color:v.color.trim(),priceMinor:v.priceMinor,stock:v.stock})) };
    } else {
      if (!Array.isArray(packages) || packages.length < 1 || packages.length > 10 || packages.some(p => !p || !text(p.name,1,80) || !text(p.description,10,1000) || !whole(p.priceMinor,0,100000000) || !whole(p.deliveryDays,1,365) || !whole(p.revisions,0,100))) return res.status(400).json({ error:'Invalid service packages' });
      input = { ...common, packages:packages.map(p => ({name:p.name.trim(),description:p.description.trim(),priceMinor:p.priceMinor,deliveryDays:p.deliveryDays,revisions:p.revisions})) };
    }
    const listing=await store.createListing(req.session.id,input);
    if (!listing) return res.status(403).json({ error:'An approved store is required' });
    res.status(201).json({ listing });
  }));
  app.get('/api/seller/listings', auth, seller, asyncRoute(async (req,res) => res.json({ listings:await store.listOwnListings(req.session.id) })));
  app.post('/api/seller/listings/:id/publish', auth, csrf, seller, asyncRoute(async (req,res) => {
    if (!uuid(req.params.id)) return res.status(400).json({ error:'Invalid listing ID' });
    const listing=await store.publishListing(req.session.id,req.params.id);
    if (!listing) return res.status(404).json({ error:'Draft listing not found' });
    res.json({ listing });
  }));
  app.get('/api/seller/listings/:id', auth, seller, asyncRoute(async (req,res) => {
    if (!uuid(req.params.id)) return res.status(400).json({error:'Invalid listing ID'});
    const listing=await store.getOwnListing(req.session.id,req.params.id);
    if (!listing) return res.status(404).json({error:'Listing not found'});
    res.json({listing});
  }));
  app.post('/api/seller/listings/:id/update', auth, csrf, seller, asyncRoute(async (req,res) => {
    const {title,description,category}=req.body || {};
    if (!uuid(req.params.id) || !text(title,3,120) || !text(description,10,2000) || !text(category,2,80)) return res.status(400).json({error:'Invalid listing details'});
    const listing=await store.updateListing(req.session.id,req.params.id,{title:title.trim(),description:description.trim(),category:category.trim()});
    if (!listing) return res.status(404).json({error:'Listing not found'});
    res.json({listing});
  }));
  app.post('/api/seller/listings/:id/unpublish', auth, csrf, seller, asyncRoute(async (req,res) => {
    if (!uuid(req.params.id)) return res.status(400).json({error:'Invalid listing ID'});
    const listing=await store.unpublishListing(req.session.id,req.params.id);
    if (!listing) return res.status(404).json({error:'Published listing not found'});
    res.json({listing});
  }));
  app.post(['/api/seller/listings/:id/options','/api/seller/listings/:id/options/:optionId'], auth, csrf, seller, asyncRoute(async (req,res) => {
    const {kind,name,size,color,priceMinor,stock,expectedRevision,description,deliveryDays,revisions}=req.body || {};
    if (!uuid(req.params.id) || (req.params.optionId !== undefined && !uuid(req.params.optionId)) || !['product','service'].includes(kind) || !text(name,1,80) || !whole(priceMinor,0,100000000)) return res.status(400).json({error:'Invalid option details'});
    let item;
    if (kind==='product') {
      if (!text(size,1,40) || !text(color,1,40) || !whole(stock,0,1000000) || (req.params.optionId && !whole(expectedRevision,0,2147483646))) return res.status(400).json({error:'Invalid product variant'});
      item={name:name.trim(),size:size.trim(),color:color.trim(),priceMinor,stock,expectedRevision};
    } else {
      if (!text(description,10,1000) || !whole(deliveryDays,1,365) || !whole(revisions,0,100)) return res.status(400).json({error:'Invalid service package'});
      item={name:name.trim(),description:description.trim(),priceMinor,deliveryDays,revisions};
    }
    const option=req.params.optionId ? await store.updateListingOption(req.session.id,req.params.id,req.params.optionId,kind,item) : await store.addListingOption(req.session.id,req.params.id,kind,item);
    if (!option) return res.status(404).json({error:'Listing option not found'});
    if (option.limitReached) return res.status(409).json({error:'Maximum options reached'});
    if (option.stale) return res.status(409).json({error:'Variant changed since you opened it. Reload the listing before editing stock.'});
    res.status(req.params.optionId ? 200 : 201).json({option});
  }));
  app.get('/api/listings', asyncRoute(async (req,res) => {
    const { market, kind, q } = req.query;
    if (!['US','UK'].includes(market) || (kind !== undefined && !['product','service'].includes(kind))) return res.status(400).json({ error:'Choose a valid market and listing type' });
    if (q !== undefined && (typeof q !== 'string' || q.length > 100)) return res.status(400).json({error:'Invalid search query'});
    const limit = req.query.limit === undefined ? 20 : Number(req.query.limit);
    const offset = req.query.offset === undefined ? 0 : Number(req.query.offset);
    if (!whole(limit,1,100) || !whole(offset,0,10000)) return res.status(400).json({ error:'Invalid pagination' });
    res.json({ listings:await store.browseListings(market,kind || null,limit,offset,q?.trim() || null),limit,offset });
  }));
  app.get('/api/listings/:id', asyncRoute(async (req,res) => {
    if (!uuid(req.params.id) || !['US','UK'].includes(req.query.market)) return res.status(400).json({ error:'Invalid listing ID or market' });
    const listing=await store.getPublicListing(req.params.id,req.query.market);
    if (!listing) return res.status(404).json({ error:'Listing not found' });
    res.json({ listing });
  }));
  app.post('/api/quote-requests', auth, csrf, asyncRoute(async (req,res) => {
    const { listingId, market, requirements } = req.body || {};
    if (!uuid(listingId) || !['US','UK'].includes(market) || !text(requirements,10,2000)) return res.status(400).json({ error:'Invalid quote request' });
    const request=await store.createQuoteRequest(req.session.id,listingId,market,requirements.trim());
    if (!request) return res.status(404).json({ error:'Service unavailable in this market' });
    res.status(201).json({ request });
  }));
  app.get('/api/quote-requests/mine', auth, asyncRoute(async (req,res) => res.json({ requests:await store.listBuyerQuoteRequests(req.session.id) })));
  app.get('/api/seller/quote-requests', auth, seller, asyncRoute(async (req,res) => res.json({ requests:await store.listSellerQuoteRequests(req.session.id) })));
  app.post('/api/seller/quote-requests/:id/quote', auth, csrf, seller, asyncRoute(async (req,res) => {
    const { scope, priceMinor, deliveryDays, revisions, expiresAt } = req.body || {};
    const date = typeof expiresAt === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(expiresAt) ? new Date(expiresAt) : null;
    if (!uuid(req.params.id) || !text(scope,10,2000) || !whole(priceMinor,0,100000000) || !whole(deliveryDays,1,365) || !whole(revisions,0,100) || !date || !Number.isFinite(date.getTime()) || date.getTime() <= Date.now() || date.getTime() > Date.now()+90*24*60*60*1000) return res.status(400).json({ error:'Invalid quote terms or expiry' });
    const quote=await store.createQuote(req.session.id,req.params.id,{scope:scope.trim(),priceMinor,deliveryDays,revisions,expiresAt:date});
    if (!quote) return res.status(409).json({ error:'Request is unavailable or already quoted' });
    res.status(201).json({ quote });
  }));
  app.post('/api/quotes/:id/respond', auth, csrf, asyncRoute(async (req,res) => {
    const { decision } = req.body || {};
    if (!uuid(req.params.id) || !['accepted','declined'].includes(decision)) return res.status(400).json({ error:'Invalid quote decision' });
    const quote=await store.respondToQuote(req.session.id,req.params.id,decision);
    if (!quote) return res.status(409).json({ error:'Quote is unavailable, expired or already answered' });
    res.json({ quote });
  }));
  // Test-only. No production payments, fulfillment or personal addresses are accepted.
  const testOrdersOnly = (req,res,next) => enableTestOrders ? next() : res.status(503).json({error:'Test orders are unavailable in this environment'});
  app.post('/api/test-orders', testOrdersOnly, auth, csrf, asyncRoute(async (req,res) => {
    const {kind,listingId,variantId,quantity,quoteId,country,requestKey}=req.body || {};
    if (!['product','quote'].includes(kind) || !['US','UK'].includes(country) || !uuid(requestKey)) return res.status(400).json({error:'Invalid test order details'});
    let input;
    if (kind==='product') {
      if (!uuid(listingId) || !uuid(variantId) || !whole(quantity,1,100)) return res.status(400).json({error:'Invalid test order details'});
      input={kind,listingId,variantId,quantity,country,requestKey};
    } else {
      if (!uuid(quoteId)) return res.status(400).json({error:'Invalid test order details'});
      input={kind,quoteId,country,requestKey};
    }
    const result=await store.createTestOrder(req.session.id,input);
    if (!result || result.conflict) return res.status(409).json({error:result?.conflict ? 'Request key already used with different details' : 'Test order is unavailable, out of stock, or outside the selected market'});
    res.status(result.replayed?200:201).json({order:result.order,replayed:result.replayed});
  }));
  app.get('/api/test-orders/mine', testOrdersOnly, auth, asyncRoute(async (req,res) => res.json({orders:await store.listTestOrders(req.session.id,false)})));
  app.get('/api/seller/test-orders', testOrdersOnly, auth, seller, asyncRoute(async (req,res) => res.json({orders:await store.listTestOrders(req.session.id,true)})));
  app.post('/api/test-orders/:id/cancel', testOrdersOnly, auth, csrf, asyncRoute(async (req,res) => {
    if (!uuid(req.params.id)) return res.status(400).json({error:'Invalid test order ID'});
    const order=await store.closeTestOrder(req.session.id,req.params.id,false);
    if (!order) return res.status(409).json({error:'Test order is unavailable or already closed'});
    res.json({order});
  }));
  app.post('/api/seller/test-orders/:id/decline', testOrdersOnly, auth, csrf, seller, asyncRoute(async (req,res) => {
    if (!uuid(req.params.id)) return res.status(400).json({error:'Invalid test order ID'});
    const order=await store.closeTestOrder(req.session.id,req.params.id,true);
    if (!order) return res.status(409).json({error:'Test order is unavailable or already closed'});
    res.json({order});
  }));
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error:'Invalid JSON' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error:'Request too large' });
    console.error('Request failed:', err.message); res.status(500).json({ error:'Internal server error' });
  });
  return app;
}
module.exports = { createApp };
