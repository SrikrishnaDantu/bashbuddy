#!/usr/bin/env node

import { checkOllama, installOllama } from '../llm.js';
import { execSync, spawn } from 'child_process';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';
import { fileURLToPath } from 'url';
import { dirname } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

const command = process.argv[2];
const args    = process.argv.slice(3);

switch (command) {

  case 'begin':
    await cmdBegin();
    break;

  case 'bash':
    await cmdBash();
    break;

  case 'list':
    if (args[0] === 'models') await cmdListModels();
    else unknown(`list ${args[0] || ''}`);
    break;

  case 'status':
    await cmdStatus();
    break;

  case 'help':
  case '--help':
  case '-h':
  case undefined:
    cmdHelp();
    break;

  default:
    unknown(command);
}

// ─── begin ────────────────────────────────────────────────────────────────────
// Installs all dependencies. Idempotent — safe to run multiple times.
async function cmdBegin() {
  console.log('bashbuddy begin\n');

  const status = await checkOllama();

  if (status === 1) {
    console.log('✓ Ollama is running');
    console.log('✓ model is ready');
    console.log('\neverything is installed. run: bashbuddy bash');
    return;
  }

  console.log('setting up dependencies...\n');
  await installOllama();
  console.log('✓ all done. run: bashbuddy bash');
}

// ─── bash ─────────────────────────────────────────────────────────────────────
// Launches the full application — server + two terminal windows.
async function cmdBash() {
  const startScript = join(ROOT, 'start.js');

  if (!existsSync(startScript)) {
    console.error('could not find start.js at:', startScript);
    process.exit(1);
  }

  // Hand off to start.js — it manages everything from here
  const child = spawn('node', [startScript], { stdio: 'inherit' });

  child.on('error', (err) => {
    console.error('failed to launch:', err.message);
    process.exit(1);
  });

  child.on('close', (code) => {
    process.exit(code ?? 0);
  });
}

// ─── list models ─────────────────────────────────────────────────────────────
// Lists all locally pulled Ollama models.
async function cmdListModels() {
  const running = await isOllamaRunning();

  if (!running) {
    console.error('Ollama is not running. Start it with: bashbuddy begin');
    process.exit(1);
  }

  try {
    const res  = await fetch('http://localhost:11434/api/tags');
    const data = await res.json();
    const models = data.models || [];

    if (models.length === 0) {
      console.log('no models pulled yet.');
      console.log('run: bashbuddy begin   to pull the default model');
      return;
    }

    console.log(`${models.length} model${models.length === 1 ? '' : 's'} available locally:\n`);
    models.forEach(m => {
      const size = (m.size / 1e9).toFixed(1) + ' GB';
      console.log(`  ${m.name.padEnd(40)} ${size}`);
    });

  } catch (err) {
    console.error('could not reach Ollama API:', err.message);
    process.exit(1);
  }
}

// ─── status ───────────────────────────────────────────────────────────────────
// Shows the current state of all dependencies.
async function cmdStatus() {
  console.log('bashbuddy status\n');

  // Ollama binary
  const installed = isOllamaInstalled();
  console.log(`  ollama installed   ${installed ? '✓' : '✗'}`);

  // Ollama server
  const running = await isOllamaRunning();
  console.log(`  ollama running     ${running ? '✓' : '✗'}`);

  // Model
  if (running) {
    const res    = await fetch('http://localhost:11434/api/tags');
    const data   = await res.json();
    const models = data.models || [];
    const has32  = models.some(m => m.name.startsWith('llama3.2'));
    console.log(`  llama3.2 pulled    ${has32 ? '✓' : '✗'}`);
    console.log(`  models available   ${models.length}`);
  } else {
    console.log(`  llama3.2 pulled    unknown (ollama not running)`);
  }

  // Port file
  const portFile = join(homedir(), '.bashbuddy', 'port');
  const serverUp = existsSync(portFile);
  console.log(`  server running     ${serverUp ? '✓  (port ' + readFileSync(portFile, 'utf8').trim() + ')' : '✗'}`);

  console.log('');
  if (!installed || !running) {
    console.log('run: bashbuddy begin   to set everything up');
  } else {
    console.log('run: bashbuddy bash    to launch');
  }
}

// ─── help ─────────────────────────────────────────────────────────────────────
function cmdHelp() {
  console.log(`
bashbuddy — a unix learning companion

usage:
  bashbuddy begin          install all dependencies (ollama, model)
  bashbuddy bash           launch the two terminal windows
  bashbuddy list models    show locally pulled ollama models
  bashbuddy status         show dependency and server status
  bashbuddy help           show this help
`);
}

// ─── unknown command ──────────────────────────────────────────────────────────
function unknown(cmd) {
  console.error(`unknown command: ${cmd}`);
  console.error('run: bashbuddy help');
  process.exit(1);
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function isOllamaInstalled() {
  try { execSync('which ollama', { stdio: 'ignore' }); return true; }
  catch { return false; }
}

async function isOllamaRunning() {
  try {
    const res = await fetch('http://localhost:11434/api/tags', { signal: AbortSignal.timeout(2000) });
    return res.ok;
  } catch { return false; }
}