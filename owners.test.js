import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { default: initSqlJs } = await import('sql.js');
const SQL = await initSqlJs();
// A database from the time when all visitors shared one list
const old = new SQL.Database();
old.run(`CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, content TEXT NOT NULL, timestamp DATETIME DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE knowledge (id INTEGER PRIMARY KEY AUTOINCREMENT, topic TEXT NOT NULL UNIQUE, fact TEXT NOT NULL, category TEXT DEFAULT 'general', updated_at DATETIME DEFAULT CURRENT_TIMESTAMP);
INSERT INTO messages (role, content) VALUES ('user', 'old message'); INSERT INTO knowledge (topic, fact) VALUES ('dog', 'Bruno');`);
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'leo-'));
fs.writeFileSync(path.join(folder, 'jarvis.sqlite'), Buffer.from(old.export()));
process.chdir(folder);
const db = await import('./db.js');

test('visitors do not see the messages and notes of others, and old data is kept', async () => {
  await db.saveMessage('anna', 'user', 'secret');
  await db.setKnowledge('anna', 'dog', 'Max');
  await db.setKnowledge('ben', 'dog', 'Rex');
  assert.deepEqual((await db.getHistory('anna')).map((m) => m.content), ['secret']);
  assert.deepEqual(await db.getHistory('ben'), []);
  assert.deepEqual((await db.getHistory('local')).map((m) => m.content), ['old message']);
  const [note] = await db.getAllKnowledge('anna');
  assert.equal(note.fact, 'Max');
  await db.deleteKnowledge('ben', note.id);
  assert.equal((await db.getAllKnowledge('anna')).length, 1);
  assert.equal((await db.getAllKnowledge('local'))[0].fact, 'Bruno');
  await db.clearHistory('ben');
  assert.equal((await db.getRecentMessages('anna')).length, 1);
});
