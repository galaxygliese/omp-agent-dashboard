---
description: Delegate a task to a background agent in the OMP Agent Dashboard
argument-hint: <agent name or role> <what to do>
allowed-tools: Bash(omp-dash:*)
---

Delegate this request to a dashboard agent: $ARGUMENTS

1. Run `omp-dash status` to list the team (name, role, service, host, current task).
2. Choose the agent: the one named at the start of the request (names match by prefix), otherwise the idle agent whose role fits best. If no agent fits, say so and suggest creating one in the dashboard (`omp-dash open`).
3. Write a self-contained prompt for it: the agent does not see this conversation, so include the goal, relevant file paths, constraints, and what "done" means.
4. Queue it with `omp-dash dispatch <agent> "<prompt>" --title "<short title>"` and report the task id.

Do not pass `--wait` unless the user asked to wait for the result; mention `omp-dash task <id>` for checking on it later.
