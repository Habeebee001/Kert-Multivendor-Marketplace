// Preview-only setup. It cannot modify the default/public schema.
const { Pool } = require('pg');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const schema = 'kert_preview_4df54135';
const branch = 'arena/4df54135-kert-multivendor-marketplace';
async function main() {
  if (process.env.VERCEL_ENV !== 'preview' || process.env.VERCEL_GIT_COMMIT_REF !== branch || process.env.ENABLE_PREVIEW_API !== 'true') {
    console.log('Preview database setup skipped'); return;
  }
  if (!process.env.DATABASE_URL) throw new Error('Preview database is not configured');
  const pool = new Pool({ connectionString:process.env.DATABASE_URL, max:1, connectionTimeoutMillis:10000 });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
    await client.query(`SET LOCAL search_path TO ${schema}`);
    for (const file of ['001_foundation.sql','002_catalog.sql','003_quotes.sql','004_auth_rate_limits.sql','005_account_tokens.sql','006_test_orders.sql','007_inventory_revision.sql']) {
      await client.query(await readFile(path.join(__dirname,'..','db',file),'utf8'));
    }
    await client.query('COMMIT');
    console.log('Preview database schema ready');
  } catch (error) { await client.query('ROLLBACK').catch(()=>{}); throw error; }
  finally { client.release(); await pool.end(); }
}
main().catch(() => { console.error('Preview database setup failed. Check connection and schema permissions in Vercel.'); process.exitCode=1; });
