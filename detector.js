import { createRequire } from 'module';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';

// bash-parser is a CommonJS module — this is how you import CJS into ESM
const require = createRequire(import.meta.url);
const parse = require('bash-parser');

const LEARNED_COMMANDS_FILE = join(homedir(), '.bashbuddy', 'commands.json');

// ─── Known commands ───────────────────────────────────────────────────────────
// Hardcoded baseline — always present regardless of learned commands.
const BASELINE_COMMANDS = new Set([
  // filesystem
  'ls', 'cd', 'pwd', 'mkdir', 'rmdir', 'rm', 'mv', 'cp', 'touch',
  'ln', 'chmod', 'chown', 'chgrp', 'stat', 'file', 'find', 'du', 'df',
  // viewing
  'cat', 'less', 'more', 'head', 'tail', 'open',
  // searching
  'grep', 'awk', 'sed', 'sort', 'uniq', 'wc', 'diff', 'which', 'type',
  // system
  'echo', 'printf', 'date', 'whoami', 'uname', 'uptime', 'ps', 'top',
  'kill', 'pkill', 'env', 'export', 'unset', 'printenv', 'clear', 'exit',
  // network
  'curl', 'wget', 'ssh', 'scp', 'rsync', 'ping', 'nc',
  // tools
  'git', 'npm', 'npx', 'node', 'python', 'python3', 'pip', 'pip3',
  'brew', 'gcc', 'vim', 'nano', 'code', 'tar', 'zip', 'unzip',
  'gzip', 'gunzip', 'sudo', 'su', 'man', 'history', 'source', 'alias',
]);

// ─── Runtime Set ─────────────────────────────────────────────────────────────
// This is what shouldAttempt checks against.
// Starts as the baseline, gets learned commands merged in on startup.
let KNOWN_COMMANDS = new Set(BASELINE_COMMANDS);

// ─── Load learned commands ────────────────────────────────────────────────────
// Reads ~/.bashbuddy/commands.json and merges into KNOWN_COMMANDS.
// Called once at startup.
export function loadLearnedCommands() {
  if (!existsSync(LEARNED_COMMANDS_FILE)) return;

  try {
    const data = JSON.parse(readFileSync(LEARNED_COMMANDS_FILE, 'utf8'));
    if (Array.isArray(data)) {
      data.forEach((cmd) => KNOWN_COMMANDS.add(cmd));
      console.log(`[detector] loaded ${data.length} learned commands`);
    }
  } catch {
    console.log('[detector] could not read learned commands file, skipping');
  }
}

// ─── Learn a new command ──────────────────────────────────────────────────────
// Adds a command to KNOWN_COMMANDS and persists to disk.
// Called after a successful LLM-generated command.
export function learnCommand(command) {
  const firstWord = command.trim().split(/\s+/)[0].toLowerCase();

  // Only learn purely alphabetic command names
  if (/[^a-z]/.test(firstWord)) return;

  // Already known — nothing to do
  if (KNOWN_COMMANDS.has(firstWord)) return;

  // Add to runtime Set
  KNOWN_COMMANDS.add(firstWord);

  // Persist — write all learned commands (everything not in baseline)
  const learned = [...KNOWN_COMMANDS].filter((cmd) => !BASELINE_COMMANDS.has(cmd));
  try {
    writeFileSync(LEARNED_COMMANDS_FILE, JSON.stringify(learned, null, 2), 'utf8');
    console.log(`[detector] learned new command: "${firstWord}"`);
  } catch {
    console.log(`[detector] could not persist learned command: "${firstWord}"`);
  }
}

// ─── shouldAttempt ────────────────────────────────────────────────────────────
// The only question the detector answers:
// should we attempt PTY execution, or go straight to the LLM?
//
// Returns:
//   { attempt: true,  raw: string }  → run it in the PTY
//   { attempt: false, raw: string }  → send to LLM
//   { attempt: false, raw: ''    }   → empty input, do nothing
export function shouldAttempt(input) {
  const trimmed = input.trim();

  // ── Check 1: empty ────────────────────────────────────────────────────────
  if (!trimmed) return { attempt: false, raw: '' };

  const firstWord = trimmed.split(/\s+/)[0];

  // ── Check 2: first word must be purely alphabetic ─────────────────────────
  // Any non-letter character (uppercase, hyphen, digit, symbol) means
  // it's not a valid bash command name → LLM immediately.
  if (/[^a-z]/.test(firstWord)) {
    return { attempt: false, raw: trimmed };
  }

  // ── Check 3: known commands list ──────────────────────────────────────────
  // Includes both baseline and learned commands.
  if (!KNOWN_COMMANDS.has(firstWord)) {
    return { attempt: false, raw: trimmed };
  }

  return { attempt: true, raw: trimmed };
}