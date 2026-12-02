#!/bin/sh
# Forwards a Claude Code hook event (JSON on stdin) to the OMP Agent Dashboard.
# Never blocks or fails the session: the POST runs detached and errors are ignored.
[ -n "$OMP_DASH_TASK_ID" ] && exit 0 # runs launched by the dashboard are tracked already
payload=$(cat)
(printf '%s' "$payload" | curl -s -m 2 -X POST \
	-H 'content-type: application/json' -H 'x-omp-dash: 1' \
	--data-binary @- "http://127.0.0.1:${OMP_DASH_PORT:-7420}/api/hooks/claude" >/dev/null 2>&1 &)
exit 0
