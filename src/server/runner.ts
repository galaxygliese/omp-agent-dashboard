import type { Subprocess } from "bun";
import { type Activity, type ActivityKind, type Agent, type DispatchItem, type Task, workspaceOf } from "../shared/types";
import { notifyTask } from "./notify";
import { createParser, type LineParser } from "./parsers";
import { collectResults, handoffContext } from "./results";
import { buildRunFiles, systemPrompt } from "./services";
import { hostFor, runScript, spawnScript } from "./ssh";
import type { Store } from "./store";

const runDir = (taskId: string): string => `"$HOME/.omp-dash/runs/${taskId}"`;
const REATTACH_DELAY_MS = 5_000;

interface LiveRun {
	parser: LineParser;
	rawTail: string[];
	result?: { text: string; isError: boolean };
	proc?: Subprocess;
	stopped?: boolean;
}

/** Extracts subtasks from a manager's ```dispatch fenced JSON block. */
export function parseDispatch(text: string): DispatchItem[] | undefined {
	const m = text.match(/```dispatch\s*\n([\s\S]*?)```/);
	if (!m) return undefined;
	try {
		const items = JSON.parse(m[1]!) as Partial<DispatchItem>[];
		const valid = (Array.isArray(items) ? items : [items]).filter(
			(i): i is DispatchItem => typeof i?.agent === "string" && typeof i.prompt === "string",
		);
		return valid.map(i => ({ agent: i.agent, prompt: i.prompt, title: i.title || i.prompt.slice(0, 60) }));
	} catch {
		return undefined;
	}
}

/**
 * Background execution. Each task runs detached (`nohup`) on its host with output in
 * `~/.omp-dash/runs/<task>/out.jsonl`, so it survives the dashboard quitting; the dashboard
 * re-attaches by tailing from the last consumed byte offset.
 */
export class Runner {
	private live = new Map<string, LiveRun>();

	constructor(private store: Store) {}

	/** Re-attach runs that were live when the server stopped, then start queued work. */
	resume(): void {
		for (const task of this.store.state.tasks) {
			if (task.status === "running" && task.run) this.attach(task);
		}
		this.schedule();
	}

	/** Starts the oldest queued task of every idle agent. */
	schedule(): void {
		const busy = new Set(this.store.state.tasks.filter(t => t.status === "running").map(t => t.agentId));
		const queued = this.store.state.tasks.filter(t => t.status === "queued").sort((a, b) => a.createdAt - b.createdAt);
		for (const task of queued) {
			if (busy.has(task.agentId)) continue;
			busy.add(task.agentId);
			void this.start(task);
		}
	}

	private agentOf(task: Task): Agent {
		const agent = this.store.state.agents.find(a => a.id === task.agentId);
		if (!agent) throw new Error("agent was deleted");
		return agent;
	}

	private note(task: Task, kind: ActivityKind, title: string, detail?: string): void {
		const entry: Activity = { at: Date.now(), kind, title, ...(detail ? { detail } : {}) };
		this.store.pushActivity(task, entry);
	}

	private async start(task: Task): Promise<void> {
		task.status = "running";
		task.startedAt = Date.now();
		this.store.changed();
		try {
			const agent = this.agentOf(task);
			const { roles, hosts, agents } = this.store.state;
			const host = hostFor(hosts, agent.hostId);
			const team = agents.map(a => ({
				agent: a,
				role: roles.find(r => r.id === a.roleId),
				host: a.hostId === "local" ? undefined : hosts.find(h => h.id === a.hostId),
			}));
			// A chat message that does not resume a session is a hand-off: the agent gets the page it is about.
			const context = task.resultId && !task.resumeSessionId ? await handoffContext(this.store, task.resultId) : "";
			const files = buildRunFiles(task, agent, systemPrompt(agent, roles.find(r => r.id === agent.roleId), team), context);
			const writes = Object.entries(files).map(([name, content]) => {
				const tag = `OMPDASH_${crypto.randomUUID().replaceAll("-", "")}`;
				return `cat > "$D/${name}" <<'${tag}'\n${content}\n${tag}`;
			});
			const script = [
				"set -e",
				`D=${runDir(task.id)}`,
				'mkdir -p "$D"',
				...writes,
				': > "$D/out.jsonl"',
				// New session: the run must survive the dashboard's process group being signalled (Ctrl-C, app quit).
				"detach() { if command -v setsid >/dev/null 2>&1; then exec setsid \"$@\"; elif command -v perl >/dev/null 2>&1; then exec perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV or die' \"$@\"; else exec \"$@\"; fi; }",
				`detach nohup sh -c 'sh "$1/cmd.sh" > "$1/out.jsonl" 2>&1 < /dev/null; echo $? > "$1/exit"' ompdash "$D" > /dev/null 2>&1 &`,
				'echo $! > "$D/pid"',
				'echo "pid:$!"',
			].join("\n");
			this.note(task, "system", `Launching ${agent.service} on ${host?.name ?? "this Mac"}`, workspaceOf(agent));
			const { code, stdout, stderr } = await runScript(host, script);
			const pid = Number(stdout.match(/pid:(\d+)/)?.[1]);
			if (code !== 0 || !pid) throw new Error(stderr.trim() || `launch failed (exit ${code})`);
			task.run = { hostId: agent.hostId, dir: `~/.omp-dash/runs/${task.id}`, pid, offset: 0 };
			this.store.changed();
			this.attach(task);
		} catch (err) {
			this.finish(task, "failed", String(err instanceof Error ? err.message : err));
		}
	}

	private liveFor(task: Task): LiveRun {
		let live = this.live.get(task.id);
		if (live) return live;
		const agent = this.agentOf(task);
		const rawTail: string[] = [];
		const created: LiveRun = { rawTail, parser: () => {} };
		created.parser = createParser(
			agent.service,
			{
				activity: (kind, title, detail) => this.note(task, kind, title, detail),
				steps: steps => {
					task.steps = steps;
					this.store.changed();
				},
				session: id => {
					if (id) task.sessionId = id;
				},
				usage: (cost, tokens) => {
					if (cost !== undefined) task.costUsd = cost;
					if (tokens !== undefined) task.tokens = tokens;
				},
				result: (text, isError) => {
					created.result = { text, isError };
				},
				file: path => {
					task.files ??= [];
					if (!task.files.includes(path)) task.files.push(path);
				},
			},
			rawTail,
		);
		this.live.set(task.id, created);
		return created;
	}

	/** Consumes complete lines from `buf`, advancing the task's byte offset. Returns the leftover partial line. */
	private consume(task: Task, live: LiveRun, buf: Buffer, final: boolean): Buffer {
		let start = 0;
		for (let nl = buf.indexOf(10); nl !== -1; nl = buf.indexOf(10, start)) {
			live.parser(buf.subarray(start, nl).toString("utf8"));
			task.run!.offset += nl - start + 1;
			start = nl + 1;
		}
		const rest = buf.subarray(start);
		if (final && rest.length) {
			live.parser(rest.toString("utf8"));
			task.run!.offset += rest.length;
			return Buffer.alloc(0);
		}
		return rest;
	}

	private attach(task: Task): void {
		let live: LiveRun;
		let host;
		try {
			live = this.liveFor(task);
			host = hostFor(this.store.state.hosts, task.run!.hostId);
		} catch (err) {
			this.finish(task, "failed", String(err instanceof Error ? err.message : err));
			return;
		}
		const script = `D=${runDir(task.id)}
[ -f "$D/out.jsonl" ] || exit 3
tail -c +${task.run!.offset + 1} -f "$D/out.jsonl" &
T=$!
trap 'kill $T 2>/dev/null' EXIT
while [ ! -f "$D/exit" ]; do
  P=$(cat "$D/pid" 2>/dev/null)
  if [ -n "$P" ] && ! kill -0 "$P" 2>/dev/null; then sleep 1; [ -f "$D/exit" ] || echo lost > "$D/exit"; fi
  sleep 1
done`;
		const proc = spawnScript(host, script);
		live.proc = proc;
		void (async () => {
			let pending: Buffer = Buffer.alloc(0);
			const reader = proc.stdout.getReader();
			for (let r = await reader.read(); !r.done; r = await reader.read()) {
				pending = this.consume(task, live, pending.length ? Buffer.concat([pending, r.value]) : Buffer.from(r.value), false);
				this.store.changed();
			}
			await proc.exited;
			if (live.stopped) return;
			await this.settle(task, live);
		})();
	}

	/** After the tail stream ends: drain the rest of the log and finish, or re-attach if the run is still alive. */
	private async settle(task: Task, live: LiveRun): Promise<void> {
		const script = `D=${runDir(task.id)}
if [ ! -f "$D/out.jsonl" ]; then echo "STATE:missing"; exit 0; fi
if [ -f "$D/exit" ]; then echo "STATE:$(cat "$D/exit")"; tail -c +${task.run!.offset + 1} "$D/out.jsonl"; else echo "STATE:running"; fi`;
		let state = "";
		try {
			const host = hostFor(this.store.state.hosts, task.run!.hostId);
			const res = await runScript(host, script, 60_000);
			const out = Buffer.from(res.stdout);
			const nl = out.indexOf(10);
			state = (nl === -1 ? out.toString() : out.subarray(0, nl).toString()).replace(/^STATE:/, "").trim();
			if (state && state !== "running" && state !== "missing") this.consume(task, live, out.subarray(nl + 1), true);
		} catch {
			state = "";
		}
		if (task.status !== "running") return;
		if (state === "" || state === "running") {
			// Connection dropped (sleep, network). The run continues detached; try again shortly.
			setTimeout(() => task.status === "running" && this.attach(task), REATTACH_DELAY_MS);
			return;
		}
		if (state === "missing") return this.finish(task, "failed", "run directory disappeared from the host");
		if (state === "lost") return this.finish(task, "failed", "agent process ended without an exit status (host restarted?)");
		const exitCode = Number(state);
		task.exitCode = exitCode;
		const res = live.result;
		if (exitCode === 0 && !res?.isError) {
			const lastText = [...task.activity].reverse().find(a => a.kind === "text")?.title ?? "";
			this.finish(task, "done", undefined, res?.text || lastText);
			return;
		}
		const why = res?.isError && res.text ? res.text : live.rawTail.slice(-6).join("\n") || `exit code ${exitCode}`;
		this.finish(task, "failed", why);
	}

	private finish(task: Task, status: "done" | "failed" | "cancelled", error?: string, result?: string): void {
		const live = this.live.get(task.id);
		if (live) {
			live.stopped = true;
			live.proc?.kill();
			this.live.delete(task.id);
		}
		if (task.status === "cancelled") status = "cancelled";
		task.status = status;
		task.endedAt = Date.now();
		if (error) {
			task.error = error;
			this.note(task, "error", status === "cancelled" ? "Cancelled" : "Failed", error);
		}
		if (result !== undefined) {
			task.result = result;
			this.note(task, "result", "Finished", result.slice(0, 600));
			const role = this.store.state.roles.find(r => r.id === this.store.state.agents.find(a => a.id === task.agentId)?.roleId);
			if (role?.delegates) task.dispatch = parseDispatch(result);
		}
		if (status === "done") {
			// Steps still open when the run ends successfully were implicitly completed.
			for (const s of task.steps) s.status = "completed";
			void this.collect(task);
		}
		notifyTask(this.store, task);
		this.store.changed();
		this.schedule();
	}

	/** Saves the answer and Markdown files of a finished task as result pages. */
	private async collect(task: Task): Promise<void> {
		try {
			const failures = await collectResults(this.store, task, this.agentOf(task));
			for (const f of failures) this.note(task, "error", "Result file not collected", f);
		} catch (err) {
			this.note(task, "error", "Results not collected", err instanceof Error ? err.message : String(err));
		}
		this.store.changed();
	}

	async cancel(task: Task): Promise<void> {
		if (task.status === "queued") {
			task.status = "cancelled";
			task.endedAt = Date.now();
			this.store.changed();
			return;
		}
		if (task.status !== "running") return;
		task.status = "cancelled";
		task.endedAt = Date.now();
		this.note(task, "error", "Cancelled by user");
		if (task.run?.pid) {
			const script = `killtree() { for c in $(pgrep -P "$1"); do killtree "$c"; done; kill -TERM "$1" 2>/dev/null; }
for c in $(pgrep -P ${task.run.pid}); do killtree "$c"; done`;
			try {
				await runScript(hostFor(this.store.state.hosts, task.run.hostId), script);
			} catch {
				// host unreachable: the run keeps going remotely, but the dashboard stops tracking it
			}
		}
		this.finish(task, "cancelled");
	}

	/** Raw JSONL output of a run (tail), for debugging. */
	async rawLog(task: Task, bytes = 200_000): Promise<string> {
		if (!task.run) return "";
		const res = await runScript(hostFor(this.store.state.hosts, task.run.hostId), `tail -c ${bytes} ${runDir(task.id)}/out.jsonl 2>/dev/null`);
		return res.stdout;
	}

	async purge(task: Task): Promise<void> {
		if (task.status === "running") await this.cancel(task);
		if (!task.run) return;
		try {
			await runScript(hostFor(this.store.state.hosts, task.run.hostId), `rm -rf ${runDir(task.id)}`);
		} catch {
			// leave the run directory behind
		}
	}

	stopAll(): void {
		for (const live of this.live.values()) {
			live.stopped = true;
			live.proc?.kill();
		}
	}
}
