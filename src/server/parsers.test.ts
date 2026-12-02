import { describe, expect, test } from "bun:test";
import type { ActivityKind, ServiceId, Step } from "../shared/types";
import { createParser } from "./parsers";
import { parseDispatch } from "./runner";

function run(service: ServiceId, lines: unknown[]) {
	const out = {
		activity: [] as { kind: ActivityKind; title: string; detail?: string }[],
		steps: [] as Step[],
		session: "",
		cost: undefined as number | undefined,
		tokens: undefined as number | undefined,
		result: undefined as { text: string; isError: boolean } | undefined,
		raw: [] as string[],
		files: [] as string[],
	};
	const parse = createParser(
		service,
		{
			activity: (kind, title, detail) => out.activity.push({ kind, title, detail }),
			steps: s => (out.steps = s),
			session: id => (out.session = id),
			usage: (c, t) => {
				out.cost = c ?? out.cost;
				out.tokens = t ?? out.tokens;
			},
			result: (text, isError) => (out.result = { text, isError }),
			file: path => out.files.push(path),
		},
		out.raw,
	);
	for (const l of lines) parse(typeof l === "string" ? l : JSON.stringify(l));
	return out;
}

describe("claude stream-json", () => {
	test("todos, tools, failed tool result, success result", () => {
		const out = run("claude", [
			{ type: "system", subtype: "init", session_id: "s1", model: "opus" },
			{
				type: "assistant",
				message: {
					content: [
						{ type: "tool_use", id: "t1", name: "TodoWrite", input: { todos: [{ content: "a", status: "completed" }, { content: "b", status: "in_progress" }] } },
						{ type: "tool_use", id: "t2", name: "Bash", input: { command: "ls -la" } },
					],
				},
			},
			{ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t2", is_error: true, content: "boom" }] } },
			{ type: "result", subtype: "success", is_error: false, result: "all good", total_cost_usd: 0.5, usage: { input_tokens: 10, output_tokens: 5 } },
		]);
		expect(out.session).toBe("s1");
		expect(out.steps).toEqual([
			{ text: "a", status: "completed" },
			{ text: "b", status: "in_progress" },
		]);
		expect(out.activity.find(a => a.kind === "tool")).toMatchObject({ title: "Bash", detail: "ls -la" });
		expect(out.activity.find(a => a.kind === "error")).toMatchObject({ title: "Bash failed", detail: "boom" });
		expect(out.result).toEqual({ text: "all good", isError: false });
		expect(out.cost).toBe(0.5);
		expect(out.tokens).toBe(15);
	});

	test("auth failure is an error result", () => {
		const out = run("claude", [{ type: "result", subtype: "success", is_error: true, result: "Failed to authenticate" }]);
		expect(out.result).toEqual({ text: "Failed to authenticate", isError: true });
	});

	test("TaskCreate/TaskUpdate build steps by 1-based id", () => {
		const out = run("claude", [
			{ type: "assistant", message: { content: [{ type: "tool_use", id: "1", name: "TaskCreate", input: { subject: "first" } }] } },
			{ type: "assistant", message: { content: [{ type: "tool_use", id: "2", name: "TaskCreate", input: { subject: "second" } }] } },
			{ type: "assistant", message: { content: [{ type: "tool_use", id: "3", name: "TaskUpdate", input: { taskId: "2", status: "in_progress" } }] } },
		]);
		expect(out.steps).toEqual([
			{ text: "first", status: "pending" },
			{ text: "second", status: "in_progress" },
		]);
	});
});

describe("codex exec --json", () => {
	test("todo_list marks the first open item in progress; turn.failed fails", () => {
		const out = run("codex", [
			{ type: "thread.started", thread_id: "th1" },
			{ type: "item.updated", item: { type: "todo_list", items: [{ text: "x", completed: true }, { text: "y", completed: false }, { text: "z", completed: false }] } },
			{ type: "item.started", item: { type: "command_execution", command: "bash -lc ls" } },
			{ type: "item.completed", item: { type: "command_execution", command: "bash -lc ls", exit_code: 2, aggregated_output: "nope" } },
			{ type: "turn.failed", error: { message: "rate limited" } },
		]);
		expect(out.session).toBe("th1");
		expect(out.steps.map(s => s.status)).toEqual(["completed", "in_progress", "pending"]);
		expect(out.activity.filter(a => a.kind === "error")).toHaveLength(1);
		expect(out.result).toEqual({ text: "rate limited", isError: true });
	});

	test("last agent message is the result", () => {
		const out = run("codex", [
			{ type: "item.completed", item: { type: "agent_message", text: "draft" } },
			{ type: "item.completed", item: { type: "agent_message", text: "final" } },
			{ type: "turn.completed", usage: { input_tokens: 100, output_tokens: 20 } },
		]);
		expect(out.result).toEqual({ text: "final", isError: false });
		expect(out.tokens).toBe(120);
	});
});

describe("omp --mode json", () => {
	test("todo phases become steps; model error fails the result", () => {
		const out = run("omp", [
			{ type: "session", id: "o1" },
			{ type: "tool_execution_end", toolName: "todo", result: { details: { phases: [{ name: "Build", tasks: [{ content: "a", status: "completed" }, { content: "b", status: "in_progress" }] }] } } },
			{ type: "message_end", message: { role: "assistant", content: [], stopReason: "error", errorMessage: "overloaded", usage: { cost: { total: 0.1 }, totalTokens: 50 } } },
			{ type: "agent_end", isTerminal: true },
		]);
		expect(out.steps).toEqual([
			{ text: "a", status: "completed", phase: "Build" },
			{ text: "b", status: "in_progress", phase: "Build" },
		]);
		expect(out.result).toEqual({ text: "overloaded", isError: true });
		expect(out.cost).toBe(0.1);
	});
});

test("non-JSON lines are kept for failure reports", () => {
	const out = run("omp", ["sh: omp: command not found", "{not json"]);
	expect(out.raw).toEqual(["sh: omp: command not found", "{not json"]);
	expect(out.result).toBeUndefined();
});

test("files written or edited are reported for every service", () => {
	const claude = run("claude", [
		{ type: "assistant", message: { content: [{ type: "tool_use", id: "1", name: "Write", input: { file_path: "/w/report.md", content: "# R" } }] } },
		{ type: "assistant", message: { content: [{ type: "tool_use", id: "2", name: "Read", input: { file_path: "/w/other.md" } }] } },
	]);
	expect(claude.files).toEqual(["/w/report.md"]);
	const codex = run("codex", [
		{ type: "item.completed", item: { type: "file_change", changes: [{ kind: "add", path: "docs/plan.md" }, { kind: "delete", path: "old.md" }] } },
	]);
	expect(codex.files).toEqual(["docs/plan.md"]);
	const omp = run("omp", [
		{ type: "tool_execution_start", toolName: "write", args: { path: "notes.md", content: "# Notes" } },
		{ type: "tool_execution_start", toolName: "edit", args: { input: "[a.md#5BF9]\nPUT 1.=1:\n+hi\n[docs/b.md#00AF]\nCUT 2" } },
		{ type: "tool_execution_start", toolName: "read", args: { path: "c.md" } },
	]);
	expect(omp.files).toEqual(["notes.md", "a.md", "docs/b.md"]);
});

test("parseDispatch reads the fenced plan and drops malformed entries", () => {
	const text = 'Plan:\n```dispatch\n[{"agent":"Kernel","title":"Fix","prompt":"fix it"},{"agent":"x"}]\n```';
	expect(parseDispatch(text)).toEqual([{ agent: "Kernel", title: "Fix", prompt: "fix it" }]);
	expect(parseDispatch("no plan")).toBeUndefined();
});
