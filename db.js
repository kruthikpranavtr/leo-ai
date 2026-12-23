import initSqlJs from 'sql.js';
import fs from 'fs';
import path from 'path';

// Project root (npm scripts run from here); works in dev and in the bundled build.
const __dirname = process.cwd();

const DB_FILE = path.join(__dirname, 'jarvis.sqlite');

let dbInstance = null;

const DEFAULT_KNOWLEDGE = [
  {
    topic: 'L.E.O. Core Intelligence Protocol',
    fact: 'L.E.O. (Logical Executive Operator) checks current facts with Google Search and remembers this conversation.',
    category: 'system',
  },
];

/**
 * Initializes the SQLite database, creating tables and seeding initial knowledge if empty.
 */
export async function initDb() {
  if (dbInstance) return dbInstance;

  const SQL = await initSqlJs();

  if (fs.existsSync(DB_FILE)) {
    const fileBuffer = fs.readFileSync(DB_FILE);
    dbInstance = new SQL.Database(fileBuffer);
  } else {
    dbInstance = new SQL.Database();
  }

  // Create messages table schema
  dbInstance.run(`
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
      owner TEXT NOT NULL DEFAULT 'local'
    );
  `);
  const columns = (table) => (dbInstance.exec(`PRAGMA table_info(${table})`)[0]?.values || []).map((row) => row[1]);
  if (!columns('messages').includes('owner')) dbInstance.run(`ALTER TABLE messages ADD COLUMN owner TEXT NOT NULL DEFAULT 'local'`);

  // Older versions had one list of notes for everybody
  if (columns('knowledge').length && !columns('knowledge').includes('owner')) dbInstance.run('ALTER TABLE knowledge RENAME TO knowledge_old');

  // Notes
  dbInstance.run(`
    CREATE TABLE IF NOT EXISTS knowledge (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner TEXT NOT NULL DEFAULT 'local',
      topic TEXT NOT NULL,
      fact TEXT NOT NULL,
      category TEXT DEFAULT 'general',
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (owner, topic)
    );
  `);
  if (columns('knowledge_old').length) {
    dbInstance.run(`INSERT OR IGNORE INTO knowledge (owner, topic, fact, category, updated_at) SELECT 'local', topic, fact, category, updated_at FROM knowledge_old; DROP TABLE knowledge_old;`);
  }

  // Older versions stored public facts here, which go out of date. They are looked up live now.
  dbInstance.run(`DELETE FROM knowledge WHERE
    (topic = 'Tamil Nadu Chief Minister & State Leadership' AND fact LIKE '%per verified current dataset%')
    OR topic = 'Temporal Baseline & Current Calendar'`);

  // Seed default knowledge if table is empty
  const countRes = dbInstance.exec('SELECT COUNT(*) as count FROM knowledge');
  const count = countRes.length && countRes[0].values ? countRes[0].values[0][0] : 0;
  if (count === 0) {
    for (const item of DEFAULT_KNOWLEDGE) {
      const stmt = dbInstance.prepare(`
        INSERT OR REPLACE INTO knowledge (topic, fact, category, updated_at) 
        VALUES (?, ?, ?, datetime('now'))
      `);
      stmt.run([item.topic, item.fact, item.category]);
      stmt.free();
    }
  }

  persistDb();
  return dbInstance;
}

/**
 * Persists in-memory SQLite state to the file system.
 */
function persistDb() {
  if (!dbInstance) return;
  try {
    const data = dbInstance.export();
    const buffer = Buffer.from(data);
    fs.writeFileSync(DB_FILE, buffer);
  } catch (err) {
    console.error('Error saving SQLite database to disk:', err);
  }
}

/**
 * Saves a message to the SQLite database.
 * @param {'user' | 'assistant'} role
 * @param {string} content
 */
export async function saveMessage(owner, role, content) {
  const db = await initDb();
  const stmt = db.prepare(`INSERT INTO messages (owner, role, content, timestamp) VALUES (?, ?, ?, datetime('now'))`);
  stmt.run([owner, role, content]);
  stmt.free();
  persistDb();
}

/**
 * Retrieves the recent N messages for context memory.
 * @param {number} limit
 */
export async function getRecentMessages(owner, limit = 10) {
  const db = await initDb();
  const res = db.exec(`
    SELECT id, role, content, timestamp 
    FROM messages 
    WHERE owner = ?
    ORDER BY id DESC 
    LIMIT ${parseInt(limit, 10)}
  `, [owner]);

  if (!res.length || !res[0].values) {
    return [];
  }

  const columns = res[0].columns;
  const rows = res[0].values.map((row) => {
    const obj = {};
    columns.forEach((col, i) => {
      obj[col] = row[i];
    });
    return obj;
  });

  // Reverse so they are in chronological order
  return rows.reverse();
}

/**
 * Retrieves full conversation history (up to limit).
 * @param {number} limit
 */
export async function getHistory(owner, limit = 50) {
  const db = await initDb();
  const res = db.exec(`
    SELECT * FROM (
      SELECT id, role, content, timestamp
      FROM messages
      WHERE owner = ?
      ORDER BY id DESC
      LIMIT ${parseInt(limit, 10)}
    ) ORDER BY id ASC
  `, [owner]);

  if (!res.length || !res[0].values) {
    return [];
  }

  const columns = res[0].columns;
  return res[0].values.map((row) => {
    const obj = {};
    columns.forEach((col, i) => {
      obj[col] = row[i];
    });
    return obj;
  });
}

/**
 * Clears all conversation history from the database.
 */
export async function clearHistory(owner) {
  const db = await initDb();
  db.run(`DELETE FROM messages WHERE owner = ?`, [owner]);
  persistDb();
}

/**
 * Retrieves all saved notes from SQLite.
 */
export async function getAllKnowledge(owner) {
  const db = await initDb();
  const res = db.exec(`
    SELECT id, topic, fact, category, updated_at 
    FROM knowledge 
    WHERE owner = ?
    ORDER BY id ASC
  `, [owner]);

  if (!res.length || !res[0].values) {
    return [];
  }

  const columns = res[0].columns;
  return res[0].values.map((row) => {
    const obj = {};
    columns.forEach((col, i) => {
      obj[col] = row[i];
    });
    return obj;
  });
}

/**
 * Sets or updates a knowledge item in the database.
 */
export async function setKnowledge(owner, topic, fact, category = 'custom') {
  if (!topic || !fact) return false;
  const db = await initDb();
  const stmt = db.prepare(`
    INSERT INTO knowledge (owner, topic, fact, category, updated_at) 
    VALUES (?, ?, ?, ?, datetime('now'))
    ON CONFLICT(owner, topic) DO UPDATE SET 
      fact = excluded.fact,
      category = excluded.category,
      updated_at = datetime('now')
  `);
  stmt.run([owner, topic.trim(), fact.trim(), category.trim()]);
  stmt.free();
  persistDb();
  return true;
}

/**
 * Deletes a knowledge record by ID.
 */
export async function deleteKnowledge(owner, id) {
  const db = await initDb();
  const stmt = db.prepare(`DELETE FROM knowledge WHERE id = ? AND owner = ?`);
  stmt.run([parseInt(id, 10), owner]);
  stmt.free();
  persistDb();
  return true;
}

/**
 * Resets the notes to the defaults.
 */
export async function resetKnowledgeToDefault(owner) {
  const db = await initDb();
  db.run(`DELETE FROM knowledge WHERE owner = ?`, [owner]);
  for (const item of DEFAULT_KNOWLEDGE) {
    const stmt = db.prepare(`
      INSERT INTO knowledge (owner, topic, fact, category, updated_at) 
      VALUES (?, ?, ?, ?, datetime('now'))
    `);
    stmt.run([owner, item.topic, item.fact, item.category]);
    stmt.free();
  }
  persistDb();
  return getAllKnowledge(owner);
}

/**
 * Builds an injected prompt text string summarizing all stored current facts.
 */
export async function getKnowledgePromptSnippet(owner) {
  const items = await getAllKnowledge(owner);
  if (!items || items.length === 0) return '';

  const lines = items.map((item) => `- [${item.topic}] (saved ${item.updated_at} UTC): ${item.fact}`);
  return `\nNOTES SAVED BY THE USER (they may be old):\n${lines.join('\n')}\n`;
}

