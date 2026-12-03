<p align="center">
  <img src="assets/banner.svg" alt="omp/s-agent: a team of coding agents on your Mac and your servers" width="100%">
</p>

# OMP Agent Dashboard

A macOS dashboard for running a team of coding agents — **omp**, **Claude Code** and **Codex** — locally or on SSH servers, in the background.

> **Unofficial.** This is an independent project. It is not affiliated with, endorsed by, or supported by [oh-my-pi (omp)](https://github.com/can1357/oh-my-pi), Anthropic (Claude Code) or OpenAI (Codex). "omp", "Claude Code" and "Codex" are used only to name the tools it works with; those names belong to their owners.

- **Agents** with editable (or generated) names, a role, a service, a host and an optional workspace folder, picked with a folder browser that works on SSH hosts too (left empty, the agent gets its own folder under `~/.omp-dash/workspaces/`). The card title is the task the agent is working on.
- **Roles** (manager, developer, reviewer, marketer, designer, researcher, or your own) whose description becomes the agent's brief. Roles marked *can delegate* see the team roster and propose subtasks, which you dispatch with one click.
- **Progress**: each task's plan is read live from the agent's todo tool (omp `todo`, Claude Code `TodoWrite`/tasks, Codex `todo_list`) and shown as steps, a segmented progress bar, and an activity timeline with tool calls, cost and tokens.
- **Results**: every finished task's final answer, plus each Markdown file the agent wrote (even on an SSH host), is kept as a readable page in the *Results* tab: rendered Markdown with tables, code and LaTeX math, searchable, downloadable as `.md`, deletable. Pages are copies under `~/.omp-dash/results/`, so they stay readable after the host goes away or the file changes.
- **Chat under a result**: ask about a page right below it. Messages go to the agent that wrote it, continuing its session; pick another agent and it gets the page's text with its first message. A conversation is one result: replies (and follow-ups from the task panel) stay in the page's chat instead of becoming new pages, and a file the agent revises from the chat updates its page in place. Tick *Background* to queue a message without waiting for the reply in progress.
- **Folders** group results by project: pick a folder when you create a task and its results land there, along with those of its follow-ups, retries and subtasks. Move a result between folders from the reader; deleting a folder keeps its results, unfiled.
- **Background runs**: every task runs detached (`nohup` in its own session) on its host with output in `~/.omp-dash/runs/<task>/`. Quit the app, sleep the laptop, drop the SSH connection: the run continues and the dashboard re-attaches where it left off.
- **SSH hosts**: import from `~/.ssh/config` or omp's `~/.omp/ssh.json`; the dashboard probes which CLIs each host has. Password-only hosts work like Terminal or VS Code: where the connection fails (host card, folder browser), *Log in with password* opens a session that every later command reuses until the network drops. Tick *Remember* to install the dashboard's own key (`~/.omp-dash/ssh/id_ed25519`) so it never asks again. The password is never saved.
- **Live sessions**: with the plugin installed, your interactive Claude Code and omp terminal sessions appear in the *Live* view with their todo progress.
- **Follow-ups** resume the same Claude Code / omp session.
- **Slack**: task results, failures and "needs input" pings posted to a channel.

## Install

```sh
curl -fsSL https://raw.githubusercontent.com/galaxygliese/omp-agent-dashboard/main/install.sh | bash
```

Needs macOS 13+, Xcode Command Line Tools (for `swiftc`) and git; Bun is installed if missing. The script builds the app, installs it to `/Applications` (or `~/Applications`), links the `omp-dash` CLI into `~/.local/bin`, and adds the plugin to Claude Code and omp when they are installed. From a checkout, `./install.sh` does the same with your local source.

Each host needs the agent CLIs you want to use, installed and logged in (`claude`, `codex`, `omp`). SSH hosts need key-based login (the dashboard uses `BatchMode=yes`) or a password session opened from the app.

## Plugin (Claude Code and omp)

The installer adds it; manually:

```sh
claude plugin marketplace add galaxygliese/omp-agent-dashboard
claude plugin install agent-dashboard@omp-agent-dashboard

omp plugin marketplace add galaxygliese/omp-agent-dashboard
omp plugin install agent-dashboard@omp-agent-dashboard
```

It provides:

| | |
| --- | --- |
| `/delegate <agent> <task>` | Hand a self-contained task to a dashboard agent; it runs in the background |
| `/dashboard` | Team status, then opens the app |
| `agent-dashboard` skill | Lets the model use the team on its own (`omp-dash dispatch`, `status`, `task`) |
| Hooks / extension | Streams interactive sessions (prompt, tools, todos, waiting-for-input) into the *Live* view |

## CLI

```text
omp-dash [serve] [--port N]               run the server (127.0.0.1:7420)
omp-dash open                             open the app (or the web UI)
omp-dash status [--json]                  agents and current tasks
omp-dash dispatch <agent> <prompt…>       queue a task (name or prefix)  [--title T] [--project F] [--wait]
omp-dash task <id> [--json]               one task: status, steps, result
```

The server also works without the app — e.g. on a Linux box: `bun src/server/index.ts serve`, then browse to `http://127.0.0.1:7420` through an SSH tunnel.

## Autonomy

Runs are headless, so nobody can answer approval prompts mid-run:

| Agent autonomy | Claude Code | Codex | omp |
| --- | --- | --- | --- |
| Safe | `--permission-mode acceptEdits` | `--full-auto` (workspace sandbox) | `--approval-mode write` |
| Full | `--permission-mode bypassPermissions` | `--dangerously-bypass-approvals-and-sandbox` | `--approval-mode yolo` |

In *Safe* mode, actions that would need approval are refused rather than waiting. Use *Full* only for trusted repositories or sandboxes.

## Slack

Create an [incoming webhook](https://api.slack.com/messaging/webhooks) for a channel, paste its URL in **Settings** (⌘7), and pick the events:

| Event | Posted when |
| --- | --- |
| Task finished | A run completes: agent, title, result excerpt, steps, duration, cost; manager plans list their proposed subtasks |
| Task failed | A run fails: the error tail |
| Live session needs input | A Claude Code session asks for permission or waits for you, or omp's `ask` tool opens a question |

*Send test* saves the settings and posts a test message; the last delivery result is shown under the form.

## Security

The server listens on `127.0.0.1` only. Mutating API calls require an `x-omp-dash: 1` header and a local `Origin`, so web pages cannot drive your agents through the browser.

## Development

```sh
bun install
bun run dev            # hot-reloading server + UI on http://127.0.0.1:7420
bun run check          # typecheck
bun test               # stream parser tests
bun run build:app      # dist/OMP Agent Dashboard.app
bun run licenses       # license check of every package that ships in the app
```

| Path | |
| --- | --- |
| `src/server/` | Bun server: API + WebSocket, background runner, SSH, CLI-output parsers, plugin hook intake |
| `src/web/` | React UI |
| `macos/` | Swift WKWebView shell and icon renderer |
| `plugins/agent-dashboard/` | Claude Code / omp plugin (commands, skill, hooks, omp extension) |

State lives in `~/.omp-dash/state.json`; run output in `~/.omp-dash/runs/` on each host.

## License

[MIT](LICENSE) © GalaxyGliese.

**Shipped dependencies.** The packages bundled into the app (React, react-markdown, remark-gfm and their dependencies, 102 in total) are all MIT, except `@ungap/structured-clone` (ISC). Both are permissive and compatible with MIT; there is no GPL code. `bun run licenses` re-checks this and fails if a copyleft or undeclared license appears. TypeScript (Apache-2.0) and the `@types` packages are development tools only and are not shipped.

**Agent CLIs are not dependencies.** The dashboard starts `omp` (MIT), `codex` (Apache-2.0) and `claude` (proprietary, [Anthropic Commercial Terms](https://www.anthropic.com/legal/commercial-terms)) as separate programs that you install yourself. None of their code is included in this repository or in the app, and the plugin talks to them only through their documented plugin/hook interfaces.

**Prebuilt app binaries.** `install.sh` builds the app on your own Mac, so this repository distributes source code only. The compiled `omp-dash` server inside the `.app` contains the [Bun](https://bun.com/docs/project/license) runtime: Bun is MIT, but it statically links JavaScriptCore/WebKit (LGPL-2) and tinycc (LGPL-2.1), plus libraries under permissive licenses listed on that page. If you redistribute a built `.app`, include those notices and follow the LGPL relinking terms described on Bun's license page.
