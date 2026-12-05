const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { PGlite } = require('@electric-sql/pglite');
const { provision } = require('../scripts/provision-preview-superadmin');

test('preview bootstrap is one-time, audited and revokes only target sessions', async () => {
  const db = new PGlite();
  try {
    await db.exec('CREATE SCHEMA kert_preview_4df54135; SET search_path TO kert_preview_4df54135');
    await db.exec(await readFile('db/001_foundation.sql','utf8'));
    const target=randomUUID(), other=randomUUID();
    for (const [id,email] of [[target,'target@example.test'],[other,'other@example.test']]) {
      await db.query('INSERT INTO users (id,email,password_hash,display_name) VALUES ($1,$2,$3,$4)',[id,email,'hash','Test']);
      await db.query("INSERT INTO sessions (token_hash,csrf_hash,user_id,expires_at) VALUES ($1,'csrf',$2,now()+interval '1 day')",[id,id]);
    }
    await assert.rejects(provision(db,randomUUID()), /existing buyer/);
    await provision(db,target);
    assert.equal((await db.query('SELECT role FROM users WHERE id=$1',[target])).rows[0].role,'superadmin');
    assert.deepEqual((await db.query('SELECT user_id FROM sessions')).rows.map(row=>row.user_id),[other]);
    const events=(await db.query('SELECT * FROM audit_events')).rows;
    assert.equal(events.length,1); assert.equal(events[0].actor_id,null); assert.equal(events[0].subject_id,target);
    await assert.rejects(provision(db,other), /already exists/);
    assert.equal((await db.query('SELECT role FROM users WHERE id=$1',[other])).rows[0].role,'buyer');
  } finally { await db.close(); }
});
