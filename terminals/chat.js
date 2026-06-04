import { createInterface } from 'readline';
import { WebSocket } from 'ws';
import { readFileSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';
import chalk from 'chalk';

const PORT_FILE = join(homedir(), '.bashbuddy', 'port');

// ─── Read port file ───────────────────────────────────────────────────────────
// The server writes this file when it starts.
// We poll for it because the server might still be booting
// when this process launches.
function getPort(retries = 20) {
  return new Promise((resolve, reject) => {
    let attempts = 0;
    const check = () => {
      try {
        const port = parseInt(readFileSync(PORT_FILE, 'utf8').trim());
        if (port > 0) return resolve(port);
      } catch {}
      if (++attempts >= retries) return reject(new Error('port file not found after retries'));
      setTimeout(check, 200);
    };
    check();
  });
}

async function main() {
  console.clear();
  console.log(chalk.green.bold('bashbuddy — window A (chat)\n'));

  // ─── Connect ────────────────────────────────────────────────────────────────
  const port = await getPort();
  console.log(chalk.gray(`connecting to ws://localhost:${port}...\n`));

  const ws = new WebSocket(`ws://localhost:${port}`);

  // readline interface — handles terminal input
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: true
  });

  let isReady = false;

  // ─── WebSocket events ────────────────────────────────────────────────────────
  ws.on('open', () => {
    // First thing we do after connecting: register our role
    ws.send(JSON.stringify({ type: 'register', role: 'chat' }));
    console.log(chalk.gray('connected to server. waiting for exec window...\n'));
  });

  ws.on('message', (raw) => {
    const msg = JSON.parse(raw);

    // Server says both windows are connected — we can start
    if (msg.type === 'ready') {
      isReady = true;
      console.log(chalk.green('both windows ready. start typing.\n'));
      prompt();
      return;
    }

    // Server echoed back an acknowledgement
    if (msg.type === 'ack') {
      console.log(chalk.gray('\n  ' + msg.text));
      prompt(); // show prompt again after ack
      return;
    }

    // The exec window disconnected
    if (msg.type === 'status') {
      console.log(chalk.yellow('\n  [' + msg.text + ']'));
      return;
    }
  });

  ws.on('close', () => {
    console.log(chalk.red('\nDisconnected from server.'));
    rl.close();
    process.exit(0);
  });

  ws.on('error', (err) => {
    console.error(chalk.red('Connection error:'), err.message);
    process.exit(1);
  });

  rl.on('close', () => {
    ws.close();
    process.exit(0);
  });

  // ─── Prompt ──────────────────────────────────────────────────────────────────
  // Shows a prompt and waits for a line of input.
  // Does nothing until both windows are registered (isReady).
  function prompt() {
    rl.question(chalk.green('› '), (input) => {
      const trimmed = input.trim();

      if (!trimmed) {
        prompt(); // empty input — show prompt again
        return;
      }

      if (!isReady) {
        console.log(chalk.yellow('  waiting for exec window to connect first...'));
        prompt();
        return;
      }

      // Send to server
      ws.send(JSON.stringify({ type: 'input', text: trimmed }));

      // Don't show prompt again until the server acks
      // (the ack handler calls prompt() when it arrives)
    });
  }
}

main().catch((err) => {
  console.error('Fatal:', err.message);
  process.exit(1);
});