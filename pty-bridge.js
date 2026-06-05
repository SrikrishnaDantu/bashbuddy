import * as pty from 'node-pty';
import { EventEmitter } from 'events';
import { homedir } from 'os';

const PROMPT = 'BASHBUDDY_PROMPT$ ';
const PROMPT_REGEX = /BASHBUDDY_PROMPT\$ /;

// Internal modes — what the handler is doing right now
const MODE_IDLE     = 'idle';
const MODE_RUNNING  = 'running';   // user command executing
const MODE_EXITCODE = 'exitcode';  // capturing echo $? silently

export class PTYBridge extends EventEmitter {
  constructor() {
    super();
    this.shell      = null;
    this.cwd        = homedir();
    this.mode       = MODE_IDLE;
    this.buffer     = '';
    this.isReady    = false;
    this.onDone     = null;   // set by .run(), called when command + exit code ready
  }

  spawn() {
    const shell = process.env.SHELL || '/bin/zsh';
    this.shell = pty.spawn(shell, ['--no-rcs'], {
      name: 'xterm-256color',
      cols: 160,
      rows: 40,
      cwd: this.cwd,
      env: {
        ...process.env,
        PROMPT: PROMPT,
        PS1: PROMPT,
        PS2: '> ',
        TERM: 'xterm-256color'
      }
    });

    // One single handler, attached once, never replaced
    this.shell.onData((data) => this._handleData(data));

    this.shell.onExit(({ exitCode }) => {
      this.emit('exit', exitCode);
    });
  }

  // ─── Run ──────────────────────────────────────────────────────────────────
  // Returns Promise<{ output, exitCode }>
  run(command) {
    return new Promise((resolve, reject) => {
      if (!this.isReady) return reject(new Error('shell not ready'));

      this.buffer = '';
      this.mode   = MODE_RUNNING;
      this.onDone = (result) => resolve(result);
      this.shell.write(command + '\r');
    });
  }

  // ─── Single data handler ──────────────────────────────────────────────────
  _handleData(data) {

    // ── Waiting for first prompt (shell init) ─────────────────────────────
    if (!this.isReady) {
      this.buffer += data;
      if (PROMPT_REGEX.test(this.buffer)) {
        this.isReady = true;
        this.buffer  = '';
        this.emit('ready');
      }
      return;
    }

    // ── Capturing exit code silently ──────────────────────────────────────
    if (this.mode === MODE_EXITCODE) {
      this.buffer += data;
      if (PROMPT_REGEX.test(this.buffer)) {
        const match = this.buffer.match(/^(\d+)\s*$/m);
        const exitCode = match ? parseInt(match[1]) : 0;
        this.buffer    = '';
        this.mode      = MODE_IDLE;
        const cb       = this.onDone;
        this.onDone    = null;
        if (cb) cb({ output: this._savedOutput, exitCode });
      }
      return;
    }

    // ── Running user command — stream to Window B ─────────────────────────
    if (this.mode === MODE_RUNNING) {
      this.buffer += data;
      this.emit('data', data);   // Window B receives this live

      if (PROMPT_REGEX.test(this.buffer)) {
        // Command finished — save output, switch to exit code capture
        this._savedOutput = this._cleanOutput(this.buffer);
        this.buffer       = '';
        this.mode         = MODE_EXITCODE;
        this.shell.write('echo $?\r');
      }
      return;
    }
  }

  // ─── Clean output ─────────────────────────────────────────────────────────
  _cleanOutput(raw) {
    return raw
      .replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '')   // strip ANSI codes
      .replace(/\r/g, '')                         // strip carriage returns
      .replace(/BASHBUDDY_PROMPT\$ ?\n?/g, '')   // strip our prompt
      .split('\n')
      .slice(1)                                   // remove echoed command line
      .join('\n')
      .trim();
  }

  destroy() {
    if (this.shell) {
      this.shell.destroy();
      this.shell = null;
    }
  }
}