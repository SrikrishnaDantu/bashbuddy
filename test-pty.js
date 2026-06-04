import * as pty from 'node-pty';

const shell = pty.spawn('/bin/zsh', ['--no-rcs'], {
  name: 'xterm',
  cols: 80,
  rows: 24,
  cwd: process.env.HOME,
  env: {
    ...process.env,
    PROMPT: 'BASHBUDDY_PROMPT$ ',
    PS1: 'BASHBUDDY_PROMPT$ ',
  }
});

shell.onData((data) => {
  console.log('got data:', JSON.stringify(data));
});

console.log('spawned');