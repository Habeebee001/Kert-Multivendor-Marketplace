const { digest } = require('./security');
// Shared, atomic fixed-window counter. The middleware fails closed on store errors.
class AuthRateLimitStore {
  constructor(store) { this.store = store; }
  init(options) { this.windowMs = options.windowMs; }
  async increment(key) {
    const result = await this.store.incrementAuthLimit(digest(`auth-ip:${key}`), this.windowMs);
    return { totalHits: result.hits, resetTime: new Date(result.expires_at) };
  }
  async decrement() { /* unused: successful requests count towards the limit */ }
  async resetKey() { /* no endpoint resets a counter */ }
}
module.exports = { AuthRateLimitStore };
