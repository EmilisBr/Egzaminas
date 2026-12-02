const path = require('node:path');
const Database = require('better-sqlite3');

const db = new Database(path.join(__dirname, 'helpdesk.db'));

db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'client'
      CHECK (role IN ('admin', 'client')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
  );

  CREATE TABLE IF NOT EXISTS questions (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
    request_type TEXT NOT NULL DEFAULT 'question'
      CHECK (request_type IN ('question', 'complaint')),
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'submitted'
      CHECK (status IN ('submitted', 'under_review', 'resolved')),
    is_public INTEGER NOT NULL DEFAULT 0 CHECK (is_public IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS answers (
    id INTEGER PRIMARY KEY,
    question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
    admin_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS helpful_votes (
    id INTEGER PRIMARY KEY,
    answer_id INTEGER NOT NULL REFERENCES answers(id) ON DELETE CASCADE,
    helpful INTEGER NOT NULL CHECK (helpful IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_questions_category
    ON questions(category_id);
  CREATE INDEX IF NOT EXISTS idx_questions_status
    ON questions(status);
  CREATE INDEX IF NOT EXISTS idx_answers_question
    ON answers(question_id);
  CREATE INDEX IF NOT EXISTS idx_helpful_votes_answer
    ON helpful_votes(answer_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_expiration
    ON sessions(expires_at);
`);

const questionColumns = new Set(
  db.prepare('PRAGMA table_info(questions)').all().map((column) => column.name)
);

if (!questionColumns.has('request_type')) {
  db.exec(`
    ALTER TABLE questions
    ADD COLUMN request_type TEXT NOT NULL DEFAULT 'question'
      CHECK (request_type IN ('question', 'complaint'))
  `);
}

if (!questionColumns.has('is_public')) {
  db.exec(`
    ALTER TABLE questions
    ADD COLUMN is_public INTEGER NOT NULL DEFAULT 0
      CHECK (is_public IN (0, 1))
  `);
}

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_questions_public
    ON questions(is_public, status)
`);

const insertCategory = db.prepare(
  'INSERT OR IGNORE INTO categories (name) VALUES (?)'
);

for (const name of ['General', 'Accounts', 'Technical support']) {
  insertCategory.run(name);
}

module.exports = db;
