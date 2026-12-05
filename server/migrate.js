const { Pool } = require('pg');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const migrations = ['001_foundation.sql', '002_catalog.sql', '003_quotes.sql','004_auth_rate_limits.sql','005_account_tokens.sql','006_test_orders.sql','007_inventory_revision.sql'];
(async () => {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const pool = new Pool({ connectionString:process.env.DATABASE_URL });
  try {
    // All current migrations are idempotent. Apply as one transaction to avoid partial schemas.
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const file of migrations) await client.query(await readFile(path.join(__dirname,'../db',file),'utf8'));
      await client.query('COMMIT');
      console.log('Foundation, catalog and quote schemas applied');
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  } finally { await pool.end(); }
})().catch(error => { console.error(error.message); process.exitCode=1; });
