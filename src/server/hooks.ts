import { basename } from "node:path";
import type { ExternalSession, ServiceId, Step } from "../shared/types";
import { notifyWaiting } from "./notify";
import { summarizeInput } from "./parsers";
import type { Store } from "./store";

type Json = Record<string, any>;

const stepStatus = (s: unknown): Step["status"] =>
	s === "completed" ? "completed" : s === "in_progress" ? "in_progress" : "pending";

/**
 * Folds a plugin hook event into the live-session list. Claude Code posts its native hook
 * payloads (`hook_event_name`, `session_id`, ...); the omp extension posts `{ event, sessionId, ... }`.
 */
export function ingestHook(store: Store, service: ServiceId, body: Json): boolean {
	const sessionId = String(body.session_id ?? body.sessionId ?? "");
	const event = String(body.hook_event_name ?? body.event ?? "");
	if (!sessionId || !event) return false;
	const id = `${service}:${sessionId}`;
	const now = Date.now();
	let s = store.state.external.find(e => e.id === id);
	if (!s) {
		const cwd = String(body.cwd ?? "");
		s = { id, service, sessionId, cwd, title: basename(cwd) || sessionId.slice(0, 8), status: "idle", steps: [], activity: [], startedAt: now, updatedAt: now } satisfies ExternalSession;
		store.state.external.push(s);
	}
	s.updatedAt = now;
	if (body.cwd) s.cwd = String(body.cwd);
	const add = (kind: "tool" | "text" | "system", title: string, detail?: string) =>
		store.pushActivity(s, { at: now, kind, title, ...(detail ? { detail } : {}) });

	switch (event) {
		case "SessionStart":
		case "session_start":
			s.status = "idle";
			add("system", "Session started");
			break;
		case "UserPromptSubmit":
		case "input": {
			const prompt = String(body.prompt ?? body.text ?? "").trim();
			if (!prompt) break;
			s.title = prompt.split("\n")[0]!.slice(0, 90);
			s.status = "running";
			add("text", `› ${prompt.slice(0, 400)}`);
			break;
		}
		case "PostToolUse":
		case "tool": {
			const name = String(body.tool_name ?? body.toolName ?? "tool");
			const input = (body.tool_input ?? body.args ?? {}) as Json;
			// omp's `ask` tool blocks the session on the user (Claude Code reports that as a Notification).
			const asking = name === "ask";
			if (asking && s.status !== "waiting") notifyWaiting(store, s, typeof input.i === "string" ? input.i : "omp is asking a question");
			s.status = asking ? "waiting" : "running";
			if (name === "TodoWrite" && Array.isArray(input.todos)) {
				s.steps = input.todos.map((t: Json) => ({ text: String(t.content ?? ""), status: stepStatus(t.status) }));
			} else if (name === "TaskCreate") {
				s.steps.push({ text: String(input.subject ?? input.description ?? "task"), status: "pending" });
			} else if (name === "TaskUpdate") {
				const step = s.steps[Number(input.taskId) - 1];
				if (step && input.status) step.status = stepStatus(input.status);
			} else {
				add("tool", name, summarizeInput(input));
			}
			break;
		}
		case "todos":
			if (Array.isArray(body.steps)) s.steps = body.steps as Step[];
			break;
		case "Notification": {
			const message = String(body.message ?? "Waiting for input");
			if (s.status !== "waiting") notifyWaiting(store, s, message);
			s.status = "waiting";
			add("system", message);
			break;
		}
		case "Stop":
		case "agent_end":
			s.status = "idle";
			break;
		case "SessionEnd":
		case "shutdown":
			s.status = "ended";
			add("system", "Session ended");
			break;
		default:
			return false;
	}
	store.changed();
	return true;
}
