import { type Agent, type Host, type Role, type Task, workspaceOf } from "../shared/types";
import { SCRIPT_PATH_PRELUDE } from "./env";

export const shq = (s: string): string => `'${s.replaceAll("'", `'\\''`)}'`;

export interface TeamMember {
	agent: Agent;
	role: Role | undefined;
	host: Host | undefined;
}

export function systemPrompt(agent: Agent, role: Role | undefined, team: TeamMember[]): string {
	const lines = [
		`You are "${agent.name}", the ${role?.name ?? "agent"} on a multi-agent team run from the OMP Agent Dashboard.`,
		role?.description ? `Your role: ${role.description}` : "",
		"You run headless in the background: nobody can answer questions mid-run, so make reasonable assumptions and state them.",
		"Track your plan with your todo/task-list tool so the dashboard can show progress steps; keep items short and update them as you go.",
		"Finish with a concise summary of what you did and the outcome.",
	].filter(Boolean);
	if (role?.delegates) {
		const others = team.filter(m => m.agent.id !== agent.id);
		lines.push(
			"",
			"## Team",
			others.length
				? others
						.map(
							m =>
								`- ${m.agent.name}: ${m.role?.name ?? m.agent.roleId} (${m.agent.service} on ${m.host?.name ?? "local"}, cwd ${workspaceOf(m.agent)})${m.role?.description ? ` — ${m.role.description}` : ""}`,
						)
						.join("\n")
				: "- (no teammates yet)",
			"",
			"## Delegation",
			"Delegate work by ending your final answer with one fenced block tagged `dispatch` holding a JSON array:",
			"```dispatch",
			'[{"agent": "<teammate name>", "title": "<short task title>", "prompt": "<self-contained instructions>"}]',
			"```",
			"Each prompt must be self-contained (teammates do not see this conversation). Only name teammates listed above.",
		);
	}
	return lines.join("\n");
}

/** Shell word for a host path: `~` / `~/…` expand to the remote user's home, everything else is quoted literally. */
export const hostPath = (p: string): string => (p === "~" ? '"$HOME"' : p.startsWith("~/") ? `"$HOME"/${shq(p.slice(2))}` : shq(p));

function cdLine(agent: Agent): string {
	const cwd = workspaceOf(agent);
	const target = hostPath(cwd);
	// A chosen workspace must already exist; the default one is created on first run.
	const create = agent.cwd ? "" : `mkdir -p ${target} && `;
	return `${create}cd ${target} || { echo "dashboard: working directory not found: ${cwd.replaceAll('"', "")}" >&2; exit 97; }`;
}

/**
 * Files written into the run directory plus the `cmd.sh` that execs the agent CLI.
 * `context` (a hand-off document) leads the prompt.
 */
export function buildRunFiles(task: Task, agent: Agent, system: string, context = ""): Record<string, string> {
	const safe = agent.autonomy === "safe";
	const model = agent.model?.trim();
	const resume = task.resumeSessionId;
	let exec: string;
	let prompt = context ? `${context}\n\n${task.prompt}` : task.prompt;
	switch (agent.service) {
		case "claude":
			exec = [
				"exec claude -p --output-format stream-json --verbose",
				'--append-system-prompt "$(cat "$D/system.txt")"',
				`--permission-mode ${safe ? "acceptEdits" : "bypassPermissions"}`,
				model ? `--model ${shq(model)}` : "",
				resume ? `--resume ${shq(resume)}` : "",
				'< "$D/prompt.txt"',
			].join(" ");
			break;
		case "codex":
			// codex has no append-system-prompt flag; the role brief leads the prompt.
			prompt = `${system}\n\n---\n\n${prompt}`;
			exec = [
				"exec codex exec --json --skip-git-repo-check",
				safe ? "--full-auto" : "--dangerously-bypass-approvals-and-sandbox",
				model ? `-m ${shq(model)}` : "",
				'- < "$D/prompt.txt"',
			].join(" ");
			break;
		case "omp":
			exec = [
				"exec omp -p --mode json",
				'--append-system-prompt "$(cat "$D/system.txt")"',
				`--approval-mode ${safe ? "write" : "yolo"}`,
				model ? `--model ${shq(model)}` : "",
				resume ? `--resume ${shq(resume)}` : "",
				'"$(cat "$D/prompt.txt")" < /dev/null',
			].join(" ");
			break;
	}
	const cmd = [
		"#!/bin/sh",
		`D="$HOME/.omp-dash/runs/${task.id}"`,
		SCRIPT_PATH_PRELUDE,
		// A dashboard started from inside a Claude Code session must not make children think they are nested.
		"unset CLAUDECODE CLAUDE_CODE_ENTRYPOINT",
		`export OMP_DASH_TASK_ID=${shq(task.id)} OMP_DASH_AGENT=${shq(agent.name)}`,
		cdLine(agent),
		exec.replace(/ {2,}/g, " "),
		"",
	].join("\n");
	return { "prompt.txt": prompt, "system.txt": system, "cmd.sh": cmd };
}
