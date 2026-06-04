import { WebSocketServer, WebSocket } from 'ws';
import { writeFileSync, mkdirSync, existsSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import getPort from 'get-port';
import { PTYBridge } from './pty-bridge.js';
import { shouldAttempt, loadLearnedCommands, learnCommand } from './detector.js';
import { checkOllama, installOllama, resolveCommand, explainCommand } from './llm.js';
import { startSession, endSession, logCommand, getRecentCommands } from './db.js';

const sessionId = startSession();

// ─── Port file ────────────────────────────────────────────────────────────────
const BASHBUDDY_DIR = join(homedir(), '.bashbuddy');
const PORT_FILE = join(BASHBUDDY_DIR, 'port');

if (!existsSync(BASHBUDDY_DIR)) mkdirSync(BASHBUDDY_DIR, { recursive: true });

// ─── Load learned commands from previous sessions ─────────────────────────────
loadLearnedCommands();

// ─── Check / install Ollama ───────────────────────────────────────────────────
const ollamaStatus = await checkOllama();
if (ollamaStatus === 0) {
  await installOllama();
} else {
  console.log('[server] Ollama is running');
}

// ─── State ────────────────────────────────────────────────────────────────────
let chatSocket = null;
let execSocket = null;

// ─── Helpers ──────────────────────────────────────────────────────────────────
function send(socket, msg) {
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(msg));
  }
}

function bothConnected() {
  return chatSocket !== null && execSocket !== null;
}

function buildContext() {
  const recent = getRecentCommands(sessionId, 5);
  if (recent.length === 0) return null;
  return recent
    .reverse()
    .map(r => r.raw_input === r.command
      ? `$ ${r.command}`
      : `"${r.raw_input}" → $ ${r.command}`)
    .join('\n');
}

// ─── PTY ──────────────────────────────────────────────────────────────────────
const pty = new PTYBridge();
pty.spawn();

await new Promise((resolve) => pty.once('ready', resolve));
console.log('[server] shell ready');

pty.on('data', (data) => {
  send(execSocket, { type: 'pty_output', data });
});

// ─── Start ────────────────────────────────────────────────────────────────────
const port = await getPort();
writeFileSync(PORT_FILE, String(port), 'utf8');

const wss = new WebSocketServer({ port });
console.log(`[server] listening on ws://localhost:${port}`);
console.log(`[server] port written to ${PORT_FILE}`);
console.log(`[server] waiting for both windows to connect...\n`);

// ─── Connection handler ───────────────────────────────────────────────────────
wss.on('connection', (ws) => {

  ws.on('message', async (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      console.log('[server] received unparseable message, ignoring');
      return;
    }

    // ── Registration ──────────────────────────────────────────────────────────
    if (msg.type === 'register') {
      if (msg.role === 'chat') {
        chatSocket = ws;
        console.log('[server] Window A (chat) connected');
      } else if (msg.role === 'exec') {
        execSocket = ws;
        console.log('[server] Window B (exec) connected');
      }
      if (bothConnected()) {
        console.log('[server] both windows connected — sending ready\n');
        send(chatSocket, { type: 'ready' });
        send(execSocket, { type: 'ready' });
      }
      return;
    }

    // ── Input from Window A ───────────────────────────────────────────────────
    if (msg.type === 'input' && ws === chatSocket) {
      const input = msg.text;
      console.log(`[server] received input: "${input}"`);

      const detection = shouldAttempt(input);

      // ── Empty input ───────────────────────────────────────────────────────
      if (!detection.raw) return;

      // ── Attempt PTY execution ─────────────────────────────────────────────
      if (detection.attempt) {
        console.log(`[server] detected as bash — attempting execution`);
        send(execSocket, { type: 'command', text: input });

        const { output, exitCode } = await pty.run(input);
        console.log(`[server] exit code: ${exitCode}`);

        if (exitCode === 0) {
          // ── Success — stream explanation to Window B ─────────────────────
          send(execSocket, { type: 'pty_done' });

          console.log(`[server] streaming explanation...`);
          send(execSocket, { type: 'explanation_start' });

          await explainCommand(input, output, (chunk) => {
            send(execSocket, { type: 'explanation_chunk', chunk });
          });

          send(execSocket, { type: 'explanation_done' });
          send(chatSocket, { type: 'ack', text: 'done.' });
          logCommand(sessionId, input, input);

        } else {
          // ── Failed — hand to LLM with error context ──────────────────────
          console.log(`[server] command failed — handing to LLM`);
          send(execSocket, { type: 'command_failed' });
          send(chatSocket, { type: 'status', text: 'command failed, figuring out what you meant...' });

          const context = buildContext();
          const { command, explanation } = await resolveCommand(input, pty.cwd, null, context);

          if (command) {
            console.log(`[server] LLM corrected command: "${command}"`);
            send(execSocket, { type: 'command', text: command });

            const { output: correctedOutput, exitCode: correctedExit } = await pty.run(command);

            if (correctedExit === 0) {
              // Learn this command for next time
              learnCommand(command);

              send(execSocket, { type: 'pty_done' });
              send(execSocket, { type: 'explanation_start' });

              await explainCommand(command, correctedOutput, (chunk) => {
                send(execSocket, { type: 'explanation_chunk', chunk });
              });

              send(execSocket, { type: 'explanation_done' });
              send(chatSocket, { type: 'ack', text: explanation });
            } else {
              // Corrected command also failed
              send(execSocket, { type: 'command_failed' });
              send(chatSocket, { type: 'ack', text: explanation });
            }
          } else {
            // LLM couldn't figure out a command
            send(chatSocket, { type: 'ack', text: explanation });
          }
          logCommand(sessionId, input, input);
        }

      // ── Send to LLM ───────────────────────────────────────────────────────
      } else {
        console.log(`[server] detected as english — sending to LLM`);
        send(execSocket, { type: 'llm_pending' });
        send(chatSocket, { type: 'status', text: 'thinking...' });

        const context = buildContext();
        const { command, explanation } = await resolveCommand(input, pty.cwd, null, context);

        if (command) {
          console.log(`[server] LLM generated command: "${command}"`);
          send(execSocket, { type: 'command', text: command });

          const { output, exitCode } = await pty.run(command);
          console.log(`[server] exit code: ${exitCode}`);

          if (exitCode === 0) {
            // Learn this command for next time
            learnCommand(command);

            send(execSocket, { type: 'pty_done' });
            send(execSocket, { type: 'explanation_start' });

            await explainCommand(command, output, (chunk) => {
              send(execSocket, { type: 'explanation_chunk', chunk });
            });

            send(execSocket, { type: 'explanation_done' });
            send(chatSocket, { type: 'ack', text: explanation });

          } else {
            // LLM-generated command failed
            send(execSocket, { type: 'command_failed' });
            send(chatSocket, { type: 'ack', text: `tried "${command}" but it failed. try rephrasing.` });
          }
        } else {
          // LLM couldn't determine a command
          send(chatSocket, { type: 'ack', text: explanation });
        }
        logCommand(sessionId, input, input);
      }

      return;
    }
  });

  // ── Disconnect handler ────────────────────────────────────────────────────
  ws.on('close', () => {
    if (ws === chatSocket) {
      console.log('[server] Window A (chat) disconnected');
      chatSocket = null;
      send(execSocket, { type: 'status', text: 'chat window disconnected' });
    } else if (ws === execSocket) {
      console.log('[server] Window B (exec) disconnected');
      execSocket = null;
      send(chatSocket, { type: 'status', text: 'exec window disconnected' });
    }
  });

  ws.on('error', (err) => {
    console.error('[server] socket error:', err.message);
  });
});

// ── Shutdown ──────────────────────────────────────────────────────────────────

function shutdown() {
  endSession(sessionId);
  pty.destroy();
  wss.close();
  process.exit(0);
}
process.on('SIGINT', () => {
  console.log('\n[server] shutting down');
  shutdown();
});