#!/usr/bin/env bun
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import pkg from "../../package.json";
import type { Agent, State, Task } from "../shared/types";
import { DATA_DIR, DEFAULT_PORT, HOME } from "./env";
import { serve } from "./server";

const APP_NAME = "OMP Agent Dashboard";
const HELP = `omp-dash ${pkg.version} — multi-agent dashboard for omp, Claude Code and Codex

Usage:
  omp-dash [serve] [--port N] [--host H]   Run the dashboard server (default 127.0.0.1:${DEFAULT_PORT})
  omp-dash open                            Open the desktop app (or the web UI)
  omp-dash status [--json]                 Agents and their current tasks
  omp-dash dispatch <agent> <prompt...>    Queue a task for an agent (name or prefix)
        [--title T] [--project F]          --project files it and its results in folder F
        [--wait]                           --wait blocks until it finishes and prints the result
  omp-dash task <id> [--json]              Show one task: status, steps, result
`;

const { values, positionals } = parseArgs({
	args: Bun.argv.slice(2),
	allowPositionals: true,
	options: {
		port: { type: "string" },
		host: { type: "string" },
		title: { type: "string" },
		project: { type: "string" },
		wait: { type: "boolean" },
		json: { type: "boolean" },
		help: { type: "boolean", short: "h" },
		version: { type: "boolean", short: "v" },
	},
});

const port = Number(values.port ?? DEFAULT_PORT);
const base = `http://127.0.0.1:${port}`;

async function api<T>(path: string, init?: RequestInit): Promise<T> {
	const res = await fetch(`${base}${path}`, {
		...init,
		headers: { "content-type": "application/json", "x-omp-dash": "1", ...init?.headers },
	});
	const body = (await res.json()) as T & { error?: string };
	if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
	return body;
}

async function healthy(): Promise<boolean> {
	try {
		return (await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(800) })).ok;
	} catch {
		return false;
	}
}

/** Starts a detached server (logs to ~/.omp-dash/server.log) unless one is already listening. */
async function ensureServer(): Promise<void> {
	if (await healthy()) return;
	mkdirSync(DATA_DIR, { recursive: true });
	// Compiled binaries run from bunfs; under `bun run` the script path must be passed along.
	const self = Bun.main.startsWith("/$bunfs") ? [process.execPath] : [process.execPath, Bun.main];
	Bun.spawn(["sh", "-c", 'log="$1"; shift; nohup "$@" >>"$log" 2>&1 &', "sh", join(DATA_DIR, "server.log"), ...self, "serve", "--port", String(port)], {
		stdio: ["ignore", "ignore", "ignore"],
	});
	for (let i = 0; i < 40; i++) {
		await Bun.sleep(250);
		if (await healthy()) return;
	}
	throw new Error(`dashboard did not start; see ${join(DATA_DIR, "server.log")}`);
}

const ICON: Record<Task["status"], string> = { queued: "○", running: "◐", done: "✔", failed: "✘", cancelled: "⊘" };

function printTask(task: Task): void {
	console.log(`${ICON[task.status]} ${task.title}  [${task.status}]  id=${task.id}`);
	for (const s of task.steps) console.log(`   ${s.status === "completed" ? "[x]" : s.status === "in_progress" ? "[>]" : "[ ]"} ${s.text}`);
	if (task.result) console.log(`\n${task.result}`);
	if (task.error) console.log(`\nerror: ${task.error}`);
}

async function main(): Promise<void> {
	if (values.version) return console.log(pkg.version);
	const [cmd = "serve", ...rest] = positionals;
	if (values.help || cmd === "help") return console.log(HELP);

	switch (cmd) {
		case "serve": {
			if (await healthy()) {
				console.log(`omp-dash is already running on ${base}`);
				return;
			}
			await serve(port, values.host ?? "127.0.0.1");
			return;
		}
		case "open": {
			const app = [join("/Applications", `${APP_NAME}.app`), join(HOME, "Applications", `${APP_NAME}.app`)].find(existsSync);
			if (app) {
				Bun.spawn(["open", app]);
				return;
			}
			await ensureServer();
			Bun.spawn(["open", base]);
			return;
		}
		case "status": {
			await ensureServer();
			const state = await api<State>("/api/state");
			if (values.json) return console.log(JSON.stringify({ agents: state.agents, tasks: state.tasks.filter(t => t.status === "running" || t.status === "queued") }, null, 2));
			if (!state.agents.length) return console.log("No agents yet. Open the dashboard: omp-dash open");
			for (const a of state.agents) {
				const role = state.roles.find(r => r.id === a.roleId)?.name ?? a.roleId;
				const host = state.hosts.find(h => h.id === a.hostId)?.name ?? "local";
				const current = state.tasks.find(t => t.agentId === a.id && t.status === "running");
				const queued = state.tasks.filter(t => t.agentId === a.id && t.status === "queued").length;
				const done = current?.steps.filter(s => s.status === "completed").length ?? 0;
				const progress = current?.steps.length ? ` ${done}/${current.steps.length}` : "";
				console.log(`${current ? "◐" : "○"} ${a.name} — ${role} · ${a.service}@${host}${current ? ` · ${current.title}${progress}` : " · idle"}${queued ? ` (+${queued} queued)` : ""}`);
			}
			return;
		}
		case "dispatch": {
			const [agent, ...words] = rest;
			if (!agent || !words.length) throw new Error("usage: omp-dash dispatch <agent> <prompt...>");
			await ensureServer();
			const task = await api<Task>("/api/tasks", {
				method: "POST",
				body: JSON.stringify({ agent, prompt: words.join(" "), title: values.title, project: values.project }),
			});
			const agents = await api<Agent[]>("/api/agents");
			console.log(`Queued "${task.title}" for ${agents.find(a => a.id === task.agentId)?.name} (task ${task.id})`);
			if (!values.wait) return;
			let last = task;
			while (last.status === "queued" || last.status === "running") {
				await Bun.sleep(2000);
				last = await api<Task>(`/api/tasks/${task.id}`);
			}
			printTask(last);
			if (last.status !== "done") process.exitCode = 1;
			return;
		}
		case "task": {
			const [id] = rest;
			if (!id) throw new Error("usage: omp-dash task <id>");
			await ensureServer();
			const task = await api<Task>(`/api/tasks/${id}`);
			if (values.json) return console.log(JSON.stringify(task, null, 2));
			printTask(task);
			return;
		}
		default:
			console.log(HELP);
			process.exitCode = 2;
	}
}

main().catch(err => {
	console.error(`omp-dash: ${err instanceof Error ? err.message : err}`);
	process.exit(1);
});
