import { spawn, execSync } from 'child_process';
import { existsSync, readFileSync, unlinkSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';
import { fileURLToPath } from 'url';
import { dirname } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT_FILE = join(homedir(), '.bashbuddy', 'port');

// ─── Clean up stale port file ─────────────────────────────────────────────────
if (existsSync(PORT_FILE)) unlinkSync(PORT_FILE);

console.log('starting bashbuddy...');

// ─── Start the server ─────────────────────────────────────────────────────────
const server = spawn('node', [join(__dirname, 'server.js')], {
  detached: false,
  stdio: 'inherit'
});

server.on('error', (err) => {
  console.error('failed to start server:', err.message);
  process.exit(1);
});

// ─── Wait for server to be ready ─────────────────────────────────────────────
console.log('waiting for server to be ready...');
await waitForPortFile();
console.log('server ready — opening terminal windows...');
await sleep(500);

// ─── Open two terminal windows ────────────────────────────────────────────────
const chatScript = join(__dirname, 'terminals', 'chat.js');
const execScript = join(__dirname, 'terminals', 'exec.js');

// Use a unique tag in the window title so we can find and close them later
const openScript = `
tell application "Terminal"
  activate

  set winA to do script "printf '\\\\033]0;bashbuddy-chat\\\\007' && node '${chatScript}'"
  delay 0.5
  set bounds of front window to {0, 0, 960, 900}

  set winB to do script "printf '\\\\033]0;bashbuddy-exec\\\\007' && node '${execScript}'"
  delay 0.5
  set bounds of front window to {960, 0, 1920, 900}
end tell
`;

try {
  execSync(`osascript << 'APPLESCRIPT'\n${openScript}\nAPPLESCRIPT`);
  console.log('terminal windows opened.');
} catch (err) {
  console.error('could not open terminal windows:', err.message);
  console.log('\nopen these manually in two terminals:');
  console.log(`  node ${chatScript}`);
  console.log(`  node ${execScript}`);
}

// ─── Shutdown ─────────────────────────────────────────────────────────────────
let shuttingDown = false;

function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;

  console.log('\nshutting down bashbuddy...');

  // Close terminal windows by their title tag
  const closeScript = `
    tell application "Terminal"
    set winList to every window
    repeat with w in winList
        try
        if name of w contains "bashbuddy-chat" or name of w contains "bashbuddy-exec" then
            close w
        end if
        end try
    end repeat
    end tell
`;

  try {
    execSync(`osascript << 'APPLESCRIPT'\n${closeScript}\nAPPLESCRIPT`);
    console.log('terminal windows closed.');
  } catch {
    // windows may have already been closed manually
  }

  server.kill();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
server.on('close', shutdown);

// ─── Helpers ─────────────────────────────────────────────────────────────────
function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

function waitForPortFile(maxWaitMs = 20000, intervalMs = 200) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const check = () => {
      if (existsSync(PORT_FILE)) {
        try {
          const port = parseInt(readFileSync(PORT_FILE, 'utf8').trim());
          if (port > 0) return resolve(port);
        } catch {}
      }
      if (Date.now() - start > maxWaitMs) {
        return reject(new Error('server did not start in time'));
      }
      setTimeout(check, intervalMs);
    };
    check();
  });
}