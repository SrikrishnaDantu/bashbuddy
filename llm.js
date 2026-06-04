import { execSync, spawn } from 'child_process';
import { platform } from 'os';

const OLLAMA_BASE = 'http://localhost:11434';
const MODEL = 'llama3.2';

// ─── checkOllama ──────────────────────────────────────────────────────────────
// Returns 1 only if BOTH conditions are true:
//   - Ollama server is running
//   - The model is pulled and ready
// Returns 0 if either is missing.
export async function checkOllama() {
  try {
    const res = await fetch(`${OLLAMA_BASE}/api/tags`, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) return 0;

    const data = await res.json();
    const models = data.models || [];
    const modelReady = models.some(m => m.name.startsWith(MODEL));

    if (!modelReady) {
      console.log(`[llm] Ollama running but model "${MODEL}" not found`);
      return 0;
    }

    return 1;
  } catch {
    return 0;
  }
}

// ─── installOllama ────────────────────────────────────────────────────────────
// Handles two cases:
//   1. Ollama not installed → install it, start it, pull the model
//   2. Ollama installed but model missing → just pull the model
export async function installOllama() {
  const os = platform();

  // Check if ollama binary exists at all
  const ollamaInstalled = isOllamaInstalled();

  if (!ollamaInstalled) {
    console.log(`[llm] Ollama not installed — installing for platform: ${os}`);

    if (os === 'darwin') {
      console.log('[llm] running: brew install ollama');
      try {
        execSync('brew install ollama', { stdio: 'inherit' });
      } catch {
        throw new Error('brew install ollama failed. Is Homebrew installed? https://brew.sh');
      }

    } else if (os === 'linux') {
      console.log('[llm] running: curl install script');
      try {
        execSync('curl -fsSL https://ollama.com/install.sh | sh', { stdio: 'inherit', shell: true });
      } catch {
        throw new Error('Ollama install failed. Try manually: https://ollama.com/download');
      }

    } else if (os === 'win32') {
      console.log('[llm] running: winget install Ollama.Ollama');
      try {
        execSync('winget install Ollama.Ollama', { stdio: 'inherit' });
      } catch {
        throw new Error('winget install failed. Try manually: https://ollama.com/download');
      }

    } else {
      throw new Error(`Unsupported platform: ${os}. Install Ollama manually: https://ollama.com`);
    }
  }

  // Start ollama serve if not already running
  const alreadyRunning = await isOllamaRunning();
  if (!alreadyRunning) {
    console.log('[llm] starting ollama serve...');
    const ollamaProcess = spawn('ollama', ['serve'], { detached: true, stdio: 'ignore' });
    ollamaProcess.unref();
    await waitForOllama();
  }

  // Pull the model if not already present
  const modelPresent = await isModelPresent();
  if (!modelPresent) {
    console.log(`[llm] pulling model: ${MODEL} (this may take a few minutes...)`);
    try {
      execSync(`ollama pull ${MODEL}`, { stdio: 'inherit' });
    } catch {
      throw new Error(`Failed to pull ${MODEL}. Check your internet connection.`);
    }
  }

  console.log('[llm] Ollama ready\n');
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function isOllamaInstalled() {
  try {
    execSync('which ollama', { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

async function isOllamaRunning() {
  try {
    const res = await fetch(`${OLLAMA_BASE}/api/tags`, { signal: AbortSignal.timeout(2000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function isModelPresent() {
  try {
    const res = await fetch(`${OLLAMA_BASE}/api/tags`, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) return false;
    const data = await res.json();
    const models = data.models || [];
    return models.some(m => m.name.startsWith(MODEL));
  } catch {
    return false;
  }
}

async function waitForOllama(maxWaitMs = 15000, intervalMs = 500) {
  const start = Date.now();
  while (Date.now() - start < maxWaitMs) {
    if (await isOllamaRunning()) return;
    await new Promise(r => setTimeout(r, intervalMs));
  }
  throw new Error('Ollama did not start in time. Try running `ollama serve` manually.');
}

// ─── resolveCommand ───────────────────────────────────────────────────────────
// Single LLM entry point for all non-bash or failed-bash inputs.
// errorOutput is null for English/unknown. Has content for failed bash attempts.
// Returns { command, explanation }
export async function resolveCommand(input, cwd, errorOutput = null, context = null) {
  const hasError   = errorOutput !== null && errorOutput.trim().length > 0;
  const hasContext = context !== null && context.trim().length > 0;
 
  // What the user wants
  const intentBlock = hasError
    ? `The user tried to run "${input}" but it failed with this error:\n${errorOutput}\n\nFigure out what they meant and provide the correct command.`
    : `The user typed: "${input}"\n\nFigure out what bash command they want to run.`;
 
  // Recent session history — gives the LLM awareness of what's been happening
  const contextBlock = hasContext
    ? `Recent commands in this session:\n${context}\n\n`
    : '';
 
  const prompt =
    `You are a bash assistant helping a beginner learn Unix.\n` +
    `Current working directory: ${cwd}\n\n` +
    `${contextBlock}` +
    `${intentBlock}\n\n` +
    `Respond with ONLY a JSON object in this exact format, no markdown, no extra text:\n` +
    `{"command": "the correct bash command", "explanation": "one warm plain-English sentence about what this command does"}\n` +
    `If there is genuinely nothing to run, set command to null.`;
 
  const response = await ollamaGenerate(prompt);
 
  try {
    const clean     = response.replace(/```[a-z]*\n?/g, '').replace(/```/g, '').trim();
    const jsonMatch = clean.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('no JSON found');
    return JSON.parse(jsonMatch[0]);
  } catch {
    return { command: null, explanation: response.trim() };
  }
}
 


// ─── explainCommand ───────────────────────────────────────────────────────────
// Streams a plain-English breakdown of a command to Window B.
export async function explainCommand(command, output, onChunk) {
  const truncatedOutput = output && output.length > 600
    ? output.slice(0, 600) + '\n... (truncated)'
    : output;

  const prompt =
    `You explain bash commands to a complete beginner learning Unix.\n` +
    `Be warm, clear, and use plain language. Keep it under 80 words.\n\n` +
    `Format — plain text only, no markdown:\n` +
    `First line: one sentence describing what the command did.\n` +
    `Then each part on its own line: <part>  →  <plain English meaning>\n` +
    `End with one short tip if relevant, starting with "tip:"\n\n` +
    `Command: ${command}\n` +
    `Output: ${truncatedOutput || '(no output)'}`;

  await ollamaStream(prompt, onChunk);
}

// ─── ollamaGenerate ───────────────────────────────────────────────────────────
async function ollamaGenerate(prompt) {
  const res = await fetch(`${OLLAMA_BASE}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, prompt, stream: false })
  });

  if (!res.ok) throw new Error(`Ollama API error: ${res.status}`);
  const data = await res.json();
  return data.response;
}

// ─── ollamaStream ─────────────────────────────────────────────────────────────
async function ollamaStream(prompt, onChunk) {
  const res = await fetch(`${OLLAMA_BASE}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, prompt, stream: true })
  });

  if (!res.ok) throw new Error(`Ollama API error: ${res.status}`);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const lines = decoder.decode(value).split('\n').filter(Boolean);
    for (const line of lines) {
      try {
        const json = JSON.parse(line);
        if (json.response) onChunk(json.response);
        if (json.done) return;
      } catch {}
    }
  }
}