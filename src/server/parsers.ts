import type { ActivityKind, ServiceId, Step, StepStatus } from "../shared/types";

/** Normalized effects of one agent CLI output line. */
export interface ParseSink {
	activity(kind: ActivityKind, title: string, detail?: string): void;
	steps(steps: Step[]): void;
	session(id: string): void;
	usage(costUsd: number | undefined, tokens: number | undefined): void;
	/** Final answer; `isError` marks a failed run reported by the CLI itself. */
	result(text: string, isError: boolean): void;
	/** A file the agent created or edited (path as the CLI reported it, possibly relative to the workspace). */
	file(path: string): void;
}

export type LineParser = (line: string) => void;

type Json = Record<string, any>;

const clip = (s: string, n = 600): string => (s.length > n ? `${s.slice(0, n)}…` : s);

/** One-line summary of a tool call's input for the activity timeline. */
export function summarizeInput(input: unknown): string {
	if (input == null) return "";
	if (typeof input !== "object") return clip(String(input), 200);
	const o = input as Json;
	for (const key of ["command", "cmd", "file_path", "path", "pattern", "url", "query", "description", "prompt", "task", "subject"]) {
		const v = o[key];
		if (typeof v === "string" && v) return clip(v.replace(/\s+/g, " "), 200);
	}
	return clip(JSON.stringify(o), 200);
}

const normalizeStatus = (s: unknown): StepStatus =>
	s === "completed" || s === "done" ? "completed" : s === "in_progress" || s === "active" ? "in_progress" : "pending";

function textOf(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.filter((b: Json) => b?.type === "text" && typeof b.text === "string")
		.map((b: Json) => b.text as string)
		.join("\n");
}

const CLAUDE_FILE_TOOLS: Record<string, true> = { Write: true, Edit: true, MultiEdit: true, NotebookEdit: true };

/** Files touched by an omp write/edit call: `path`, or the `[path#TAG]` section headers of a hashline edit. */
function ompEditedFiles(args: Json | undefined): string[] {
	if (typeof args?.path === "string") return [args.path];
	if (typeof args?.input !== "string") return [];
	return [...args.input.matchAll(/^\[([^\]#]+)#[0-9A-Fa-f]{4}\]/gm)].map(m => m[1]!);
}

function claudeParser(sink: ParseSink): LineParser {
	const toolNames = new Map<string, string>();
	// Claude Code's task-list tools (TaskCreate/TaskUpdate) address items by 1-based id.
	const taskSteps: Step[] = [];
	return line => {
		const ev = JSON.parse(line) as Json;
		switch (ev.type) {
			case "system":
				if (ev.subtype === "init") {
					sink.session(ev.session_id);
					sink.activity("system", `Session started · ${ev.model ?? "claude"}`);
				}
				return;
			case "assistant": {
				for (const block of (ev.message?.content ?? []) as Json[]) {
					if (block.type === "text" && block.text?.trim()) sink.activity("text", clip(block.text.trim()));
					if (block.type !== "tool_use") continue;
					toolNames.set(block.id, block.name);
					const input = (block.input ?? {}) as Json;
					if (block.name === "TodoWrite" && Array.isArray(input.todos)) {
						sink.steps(input.todos.map((t: Json) => ({ text: String(t.content ?? t.activeForm ?? ""), status: normalizeStatus(t.status) })));
						continue;
					}
					if (block.name === "TaskCreate") {
						taskSteps.push({ text: String(input.subject ?? input.description ?? "task"), status: "pending" });
						sink.steps([...taskSteps]);
						continue;
					}
					if (block.name === "TaskUpdate") {
						const step = taskSteps[Number(input.taskId) - 1];
						if (step && input.status) step.status = normalizeStatus(input.status);
						sink.steps([...taskSteps]);
						continue;
					}
					const edited = CLAUDE_FILE_TOOLS[block.name] ? (input.file_path ?? input.notebook_path) : undefined;
					if (typeof edited === "string") sink.file(edited);
					sink.activity("tool", block.name, summarizeInput(input));
				}
				return;
			}
			case "user":
				for (const block of (ev.message?.content ?? []) as Json[]) {
					if (block.type === "tool_result" && block.is_error) {
						sink.activity("error", `${toolNames.get(block.tool_use_id) ?? "tool"} failed`, clip(textOf(block.content) || String(block.content ?? "")));
					}
				}
				return;
			case "result": {
				const usage = ev.usage as Json | undefined;
				const tokens = usage ? (usage.input_tokens ?? 0) + (usage.output_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) : undefined;
				sink.usage(ev.total_cost_usd, tokens);
				if (ev.session_id) sink.session(ev.session_id);
				sink.result(String(ev.result ?? (ev.errors ? JSON.stringify(ev.errors) : "")), Boolean(ev.is_error) || ev.subtype !== "success");
				return;
			}
		}
	};
}

function codexParser(sink: ParseSink): LineParser {
	let lastMessage = "";
	let tokens = 0;
	return line => {
		const ev = JSON.parse(line) as Json;
		const item = ev.item as Json | undefined;
		switch (ev.type) {
			case "thread.started":
				sink.session(ev.thread_id);
				sink.activity("system", "Thread started");
				return;
			case "item.started":
			case "item.updated":
			case "item.completed": {
				if (!item) return;
				const done = ev.type === "item.completed";
				switch (item.type) {
					case "todo_list": {
						const items = (item.items ?? []) as Json[];
						let marked = false;
						sink.steps(
							items.map(t => {
								if (t.completed) return { text: String(t.text), status: "completed" as const };
								const status: StepStatus = marked ? "pending" : "in_progress";
								marked = true;
								return { text: String(t.text), status };
							}),
						);
						return;
					}
					case "command_execution":
						if (ev.type === "item.started") sink.activity("tool", "shell", clip(String(item.command ?? ""), 200));
						else if (done && item.exit_code && item.exit_code !== 0)
							sink.activity("error", `shell exited ${item.exit_code}`, clip(String(item.aggregated_output ?? ""), 400));
						return;
					case "file_change":
						if (!done) return;
						for (const c of (item.changes ?? []) as Json[]) if (c.kind !== "delete" && typeof c.path === "string") sink.file(c.path);
						sink.activity("tool", "edit", ((item.changes ?? []) as Json[]).map(c => `${c.kind} ${c.path}`).join(", "));
						return;
					case "mcp_tool_call":
						if (ev.type === "item.started") sink.activity("tool", `${item.server}.${item.tool}`, summarizeInput(item.arguments));
						return;
					case "web_search":
						if (ev.type === "item.started") sink.activity("tool", "web_search", String(item.query ?? ""));
						return;
					case "agent_message":
						if (done && item.text) {
							lastMessage = String(item.text);
							sink.activity("text", clip(lastMessage));
						}
						return;
					case "error":
						sink.activity("error", "error", String(item.message ?? ""));
						return;
				}
				return;
			}
			case "turn.completed": {
				const u = (ev.usage ?? {}) as Json;
				tokens += (u.input_tokens ?? 0) + (u.output_tokens ?? 0);
				sink.usage(undefined, tokens);
				sink.result(lastMessage, false);
				return;
			}
			case "turn.failed":
				sink.result(String(ev.error?.message ?? "turn failed"), true);
				return;
			case "error":
				sink.activity("error", "codex", String(ev.message ?? ""));
				return;
		}
	};
}

function ompParser(sink: ParseSink): LineParser {
	let lastText = "";
	let lastError = "";
	let cost = 0;
	let tokens = 0;
	return line => {
		const ev = JSON.parse(line) as Json;
		switch (ev.type) {
			case "session":
				sink.session(ev.id);
				sink.activity("system", "Session started");
				return;
			case "tool_execution_start":
				if (ev.toolName === "write" || ev.toolName === "edit") for (const f of ompEditedFiles(ev.args)) sink.file(f);
				if (ev.toolName !== "todo") sink.activity("tool", ev.toolName, summarizeInput(ev.args));
				return;
			case "tool_execution_end": {
				const phases = ev.result?.details?.phases as Json[] | undefined;
				if (ev.toolName === "todo" && Array.isArray(phases)) {
					sink.steps(
						phases.flatMap(p =>
							((p.tasks ?? []) as Json[]).map(t => ({ text: String(t.content), status: normalizeStatus(t.status), phase: String(p.name) })),
						),
					);
				}
				if (ev.isError) sink.activity("error", `${ev.toolName} failed`, clip(textOf(ev.result?.content)));
				return;
			}
			case "message_end": {
				const msg = ev.message as Json;
				if (msg?.role !== "assistant") return;
				const text = textOf(msg.content).trim();
				if (text) {
					lastText = text;
					sink.activity("text", clip(text));
				}
				if (msg.usage) {
					cost += msg.usage.cost?.total ?? 0;
					tokens += msg.usage.totalTokens ?? 0;
					sink.usage(cost, tokens);
				}
				if (msg.stopReason === "error") lastError = String(msg.errorMessage ?? "model error");
				else lastError = "";
				return;
			}
			case "agent_end":
				if (ev.isTerminal === false) return;
				sink.result(lastError || lastText, Boolean(lastError));
				return;
		}
	};
}

const FACTORIES: Record<ServiceId, (sink: ParseSink) => LineParser> = {
	claude: claudeParser,
	codex: codexParser,
	omp: ompParser,
};

/**
 * Line parser for a service's JSONL stream. Non-JSON lines (stderr, shell errors) become
 * system activity and are kept so a failed run can report why.
 */
export function createParser(service: ServiceId, sink: ParseSink, rawTail: string[]): LineParser {
	const parse = FACTORIES[service](sink);
	return line => {
		const trimmed = line.trim();
		if (!trimmed) return;
		if (trimmed.startsWith("{")) {
			try {
				parse(trimmed);
				return;
			} catch {
				// fall through: not a protocol line
			}
		}
		rawTail.push(trimmed);
		if (rawTail.length > 20) rawTail.shift();
		sink.activity("system", clip(trimmed, 300));
	};
}
