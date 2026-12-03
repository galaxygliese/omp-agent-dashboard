---
name: agent-dashboard
description: Use when the user wants to hand work to background agents managed by the OMP Agent Dashboard (manager, developer, marketer, reviewer… running Claude Code, Codex or omp locally or over SSH), check on their progress, or collect their results.
---

# OMP Agent Dashboard

The dashboard runs a team of named agents. Each agent has a role (its brief), a service (`claude`, `codex` or `omp`), a host (this Mac or an SSH server) and a working directory. Tasks run detached in the background and keep going when the app or this session closes.

Drive it with the `omp-dash` CLI (it starts the dashboard server if needed):

| Command | Does |
| --- | --- |
| `omp-dash status` | Agents, their current task and step progress, queue sizes |
| `omp-dash status --json` | Same, machine-readable (agents + running/queued tasks) |
| `omp-dash dispatch <agent> "<prompt>" [--title T] [--project F]` | Queue a task; `<agent>` is a name or name prefix; `--project` files its results in an existing folder |
| `omp-dash dispatch <agent> "<prompt>" --wait` | Queue and block until done; prints steps and the result |
| `omp-dash task <id> [--json]` | One task: status, plan steps, result or error |
| `omp-dash open` | Open the desktop app |

## Delegating well

- Agents do not see your conversation. Prompts must be self-contained: goal, files, constraints, definition of done.
- One agent runs one task at a time; extra tasks queue behind it. Spread independent work across agents.
- Match the role: implementation → developer, review → reviewer, copy/launch text → marketer. A manager agent plans and proposes subtasks for the others, which the user dispatches from the dashboard.
- Prefer dispatching without `--wait` for long work, then check with `omp-dash task <id>`.
