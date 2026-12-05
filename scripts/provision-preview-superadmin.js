// Operator-only bootstrap for the isolated development preview. Never exposed via HTTP.
const { Pool } = require('pg');
const { randomUUID } = require('node:crypto');
const schema = 'kert_preview_4df54135';

async function provision(client, userId) {
  await client.query('BEGIN');
  try {
    // Serialize all bootstrap attempts, including attempts targeting different users.
    await client.query(`LOCK TABLE ${schema}.users IN EXCLUSIVE MODE`);
    const existing = await client.query(`SELECT id FROM ${schema}.users WHERE role = 'superadmin' LIMIT 1`);
    if (existing.rows.length) throw new Error('A superadmin already exists; bootstrap is disabled.');
    const result = await client.query(`UPDATE ${schema}.users SET role = 'superadmin' WHERE id = $1 AND role = 'buyer' RETURNING id`, [userId]);
    if (!result.rows.length) throw new Error('Target must be an existing buyer account.');
    await client.query(`DELETE FROM ${schema}.sessions WHERE user_id = $1`, [userId]);
    await client.query(`INSERT INTO ${schema}.audit_events (id, actor_id, action, subject_id, details) VALUES ($1, NULL, 'preview_superadmin_bootstrap', $2, $3::jsonb)`, [randomUUID(), userId, JSON.stringify({source:'operator-cli'})]);
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; }
}

async function main() {
  const id = process.argv[2];
  if (process.argv.length !== 3 || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id || '') || process.env.CONFIRM_PREVIEW_SUPERADMIN !== 'I_UNDERSTAND_PREVIEW_ONLY' || !process.env.DATABASE_URL) {
    throw new Error('Provide a user UUID, DATABASE_URL, and CONFIRM_PREVIEW_SUPERADMIN=I_UNDERSTAND_PREVIEW_ONLY.');
  }
  const pool = new Pool({connectionString:process.env.DATABASE_URL, max:1, connectionTimeoutMillis:10000});
  try {
    const client = await pool.connect();
    try { await provision(client, id); } finally { client.release(); }
    console.log('Preview superadmin provisioned; all target sessions revoked.');
  } finally { await pool.end(); }
}
if (require.main === module) main().catch(error => { console.error(`Preview bootstrap failed: ${error.message}`); process.exitCode = 1; });
module.exports = { provision };
