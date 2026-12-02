<p align="center">
  <img src="assets/banner.svg" alt="omp/agents: a team of coding agents on your Mac and your servers" width="100%">
</p>

# OMP Agent Dashboard

A macOS dashboard for running a team of coding agents — **omp**, **Claude Code** and **Codex** — locally or on SSH servers, in the background.

- **Agents** with editable (or generated) names, a role, a service, a host and an optional workspace folder, picked with a folder browser that works on SSH hosts too (left empty, the agent gets its own folder under `~/.omp-dash/workspaces/`). The card title is the task the agent is working on.
- **Roles** (manager, developer, reviewer, marketer, designer, researcher, or your own) whose description becomes the agent's brief. Roles marked *can delegate* see the team roster and propose subtasks, which you dispatch with one click.
- **Progress**: each task's plan is read live from the agent's todo tool (omp `todo`, Claude Code `TodoWrite`/tasks, Codex `todo_list`) and shown as steps, a segmented progress bar, and an activity timeline with tool calls, cost and tokens.
- **Results**: every finished task's final answer, plus each Markdown file the agent wrote (even on an SSH host), is kept as a readable page in the *Results* tab: rendered Markdown with tables and code, searchable, downloadable as `.md`, deletable. Pages are copies under `~/.omp-dash/results/`, so they stay readable after the host goes away or the file changes.
- **Background runs**: every task runs detached (`nohup` in its own session) on its host with output in `~/.omp-dash/runs/<task>/`. Quit the app, sleep the laptop, drop the SSH connection: the run continues and the dashboard re-attaches where it left off.
- **SSH hosts**: import from `~/.ssh/config` or omp's `~/.omp/ssh.json`; the dashboard probes which CLIs each host has.
- **Live sessions**: with the plugin installed, your interactive Claude Code and omp terminal sessions appear in the *Live* view with their todo progress.
- **Follow-ups** resume the same Claude Code / omp session.
- **Slack**: task results, failures and "needs input" pings posted to a channel.

## Install

```sh
curl -fsSL https://raw.githubusercontent.com/galaxygliese/omp-agent-dashboard/main/install.sh | bash
```

Needs macOS 13+, Xcode Command Line Tools (for `swiftc`) and git; Bun is installed if missing. The script builds the app, installs it to `/Applications` (or `~/Applications`), links the `omp-dash` CLI into `~/.local/bin`, and adds the plugin to Claude Code and omp when they are installed. From a checkout, `./install.sh` does the same with your local source.

Each host needs the agent CLIs you want to use, installed and logged in (`claude`, `codex`, `omp`). SSH hosts must accept key-based login (the dashboard uses `BatchMode=yes`).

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
omp-dash dispatch <agent> <prompt…>       queue a task (name or prefix)  [--title T] [--wait]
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
```

| Path | |
| --- | --- |
| `src/server/` | Bun server: API + WebSocket, background runner, SSH, CLI-output parsers, plugin hook intake |
| `src/web/` | React UI |
| `macos/` | Swift WKWebView shell and icon renderer |
| `plugins/agent-dashboard/` | Claude Code / omp plugin (commands, skill, hooks, omp extension) |

State lives in `~/.omp-dash/state.json`; run output in `~/.omp-dash/runs/` on each host.
