import { WebSocket } from 'ws';
import { readFileSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';
import chalk from 'chalk';

const PORT_FILE = join(homedir(), '.bashbuddy', 'port');

function getPort(retries = 20) {
  return new Promise((resolve, reject) => {
    let attempts = 0;
    const check = () => {
      try {
        const port = parseInt(readFileSync(PORT_FILE, 'utf8').trim());
        if (port > 0) return resolve(port);
      } catch {}
      if (++attempts >= retries) return reject(new Error('port file not found'));
      setTimeout(check, 200);
    };
    check();
  });
}

async function main() {
  console.clear();
  console.log(chalk.magenta.bold('bashbuddy — exec\n'));

  const port = await getPort();
  const ws = new WebSocket(`ws://localhost:${port}`);

  ws.on('open', () => {
    ws.send(JSON.stringify({ type: 'register', role: 'exec' }));
  });

  ws.on('message', (raw) => {
    const msg = JSON.parse(raw);

    switch (msg.type) {

      case 'ready':
        console.log(chalk.gray('ready. watching for commands...\n'));
        break;

      // Command about to run — show it
      case 'command':
        console.log('\n' + chalk.bold.white('$ ') + chalk.cyan(msg.text) + '\n');
        break;

      // Raw PTY output — strip noise and display
      case 'pty_output':
        const cleaned = msg.data
          .replace(/BASHBUDDY_PROMPT\$\s*/g, '')
          .replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '')
          .replace(/\r/g, '');
        if (cleaned.trim()) process.stdout.write(cleaned);
        break;

      // PTY finished — divider before explanation
      case 'pty_done':
        console.log('\n' + chalk.gray('─────────────────────────────'));
        break;

      // Explanation streaming in token by token
      case 'explanation_start':
        console.log(chalk.bold.cyan('\nwhat just happened\n'));
        break;

      case 'explanation_chunk':
        const stripped = msg.chunk.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
        process.stdout.write(chalk.white(stripped));
        break;

      case 'explanation_done':
        console.log('\n' + chalk.gray('─────────────────────────────\n'));
        break;

      // Command failed
      case 'command_failed':
        console.log('\n' + chalk.red('command failed.'));
        console.log(chalk.gray('─────────────────────────────'));
        break;

      // LLM is thinking
      case 'llm_pending':
        console.log(chalk.gray('thinking...\n'));
        break;

      case 'status':
        console.log(chalk.yellow(`\n${msg.text}\n`));
        break;
    }
  });

  ws.on('close', () => {
    console.log(chalk.red('\ndisconnected.'));
    process.exit(0);
  });

  ws.on('error', (err) => {
    console.error(chalk.red('error:'), err.message);
    process.exit(1);
  });
}

main().catch((err) => {
  console.error('Fatal:', err.message);
  process.exit(1);
});