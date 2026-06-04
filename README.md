# bashbuddy

Ever wondered what command to run when you're staring at a terminal? The usual path is familiar: Google it, scan Stack Overflow, paste an AI-generated answer and hope for the best. You run the command but you don't really understand what just happened.

bashbuddy removes that gap. Type what you want in plain English ("show me everything in this folder") and watch the right command execute in real time. A plain-English explanation follows immediately, breaking down exactly what ran and why. Less googling, more learning.

## What does bashbuddy do?

bashbuddy opens two terminal windows side by side every time it starts. The left window is where you talk: type what you want to do. The right window is where it happens: commands execute and results appear in real time.

You can express yourself in three ways:

Type in plain English ("move me into the Documents folder") and bashbuddy translates it into the right command using a local LLM running entirely on your machine. No data leaves your computer.

Type raw bash directly (`cd Documents`) and it runs immediately. bashbuddy recognises it as a command and executes it without any translation step.

Type something close but not quite right (`cdd Documents`) and bashbuddy figures out what you meant, runs the correct command, and explains what it fixed.

In all three cases the right window shows the same thing: the command that ran, its output, and a plain-English breakdown of what just happened and why. No googling. No copying and pasting. Just type, watch, and learn.

## How does bashbuddy work?

bashbuddy has three components: a server, Window A, and Window B. This split design keeps things interactive — large command outputs appear in their own window so you never have to scroll back through a conversation to find results.

When bashbuddy starts, the server finds a free port and writes it to a file. Window A and Window B read that file and connect to the server through it. Neither window talks to the other directly — all communication flows through the server.

A core part of the application is translating plain English into real bash commands. This is handled by llama3.2, a lightweight model running locally through Ollama. No queries leave your machine.

Once the LLM is ready, bashbuddy initialises a PTY bridge. A PTY (Pseudo Terminal) is a channel that connects the server to a real bash shell. When you type in Window A, your keystrokes travel to the server via WebSocket. The server then detects whether it is bash or English, translates if needed, and writes the final command into the PTY — bash receives it exactly as if you had typed it yourself. The output flows back to the server and is forwarded to Window B in real time.

![bashbuddy flow diagram](./flow.svg)

## Installation

**Prerequisites**

- Node.js 18 or above
- npm
- macOS or Linux
- Homebrew (macOS only, for automatic Ollama installation)

**Install bashbuddy globally:**

```bash
npm install -g @sdantu/bashbuddy
```

**Run setup.** This installs Ollama, starts it, and pulls the llama3.2 model. Safe to run multiple times — if everything is already installed it will confirm and move on:

```bash
bashbuddy begin
```

**Launch:**

```bash
bashbuddy bash
```

Two terminal windows will open side by side. You're ready.

## Usage

Once both windows are open, type in the left window. The right window handles everything else.

**Plain English:**
```
> show me what files are in my Documents folder
```
bashbuddy translates this, runs `ls -la ~/Documents`, and explains what each part of the command did.

**Raw bash:**
```
> cd Documents
```
Recognised as a bash command and executed immediately.

**Typos and mistakes:**
```
> cdd Documents
```
bashbuddy detects the error, corrects it to `cd Documents`, runs it, and explains what was fixed.

**Other commands:**

```bash
bashbuddy status         # check if Ollama is running and the model is ready
bashbuddy list models    # show all locally pulled Ollama models
bashbuddy help           # show all available commands
```