---
description: Show the dashboard team's status and open the OMP Agent Dashboard
allowed-tools: Bash(omp-dash:*)
---

1. Run `omp-dash status` and summarize it as a short table: agent, role, service@host, current task and progress, queued count.
2. Run `omp-dash open` to bring up the app.

If `omp-dash` is not installed, tell the user to install it with:
`curl -fsSL https://raw.githubusercontent.com/galaxygliese/omp-agent-dashboard/main/install.sh | bash`
