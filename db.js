import Database from 'better-sqlite3';
import { mkdirSync, existsSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';

const BASHBUDDY_DIR = join(homedir(), '.bashbuddy');
const DB_PATH       = join(BASHBUDDY_DIR, 'db.sqlite');

if (!existsSync(BASHBUDDY_DIR)) mkdirSync(BASHBUDDY_DIR, { recursive: true });

const db = new Database(DB_PATH);

// WAL mode — better performance, allows reads while writing
db.pragma('journal_mode = WAL');

// ─── Schema ───────────────────────────────────────────────────────────────────
// Creates tables only if they don't already exist.
// Safe to call every time bashbuddy starts.
db.exec(`
  CREATE TABLE IF NOT EXISTS sessions (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    ended_at   TEXT
  );

  CREATE TABLE IF NOT EXISTS commands (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id  INTEGER NOT NULL REFERENCES sessions(id),
    raw_input   TEXT NOT NULL,
    command     TEXT NOT NULL,
    executed_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );
`);

// ─── Sessions ─────────────────────────────────────────────────────────────────

// Call once when bashbuddy bash starts.
// Returns the new session id.
export function startSession() {
  const result = db.prepare(`INSERT INTO sessions DEFAULT VALUES`).run();
  return result.lastInsertRowid;
}

// Call when bashbuddy closes.
export function endSession(sessionId) {
  db.prepare(`
    UPDATE sessions SET ended_at = datetime('now', 'localtime') WHERE id = ?
  `).run(sessionId);
}

// ─── Commands ─────────────────────────────────────────────────────────────────

// Log every command that runs.
// raw_input  — what she actually typed ("show me my files" or "ls -la")
// command    — the bash command that executed (may differ if LLM translated)
export function logCommand(sessionId, rawInput, command) {
  db.prepare(`
    INSERT INTO commands (session_id, raw_input, command)
    VALUES (?, ?, ?)
  `).run(sessionId, rawInput, command);
}

// Get the last N commands from the current session.
// Used to give the LLM context about what's been running.
export function getRecentCommands(sessionId, limit = 5) {
  return db.prepare(`
    SELECT raw_input, command, executed_at
    FROM commands
    WHERE session_id = ?
    ORDER BY executed_at DESC
    LIMIT ?
  `).all(sessionId, limit);
}

export default db;