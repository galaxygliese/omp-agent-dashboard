/**
 * Streams interactive omp sessions into the OMP Agent Dashboard's "Live" view.
 * Fire-and-forget POSTs to the local dashboard; a missing dashboard costs one refused connection.
 */

interface Ctx {
	cwd: string;
	hasUI?: boolean;
	sessionManager: { getSessionId(): string };
}
interface ToolEvent {
	toolName?: string;
	args?: unknown;
	result?: { details?: { phases?: unknown } };
}
interface Api {
	on(event: "input", handler: (event: { text?: unknown }, ctx: Ctx) => void): void;
	on(event: "tool_execution_start" | "tool_execution_end", handler: (event: ToolEvent, ctx: Ctx) => void): void;
	on(event: string, handler: (event: unknown, ctx: Ctx) => void): void;
}
interface Phase {
	name?: string;
	tasks?: { content?: string; status?: string }[];
}

const ENDPOINT = `http://127.0.0.1:${process.env.OMP_DASH_PORT ?? "7420"}/api/hooks/omp`;

function post(ctx: Ctx, body: Record<string, unknown>): void {
	// Runs the dashboard launched itself are already tracked; subagents (no UI) would only add noise.
	if (process.env.OMP_DASH_TASK_ID || ctx.hasUI === false) return;
	fetch(ENDPOINT, {
		method: "POST",
		headers: { "content-type": "application/json", "x-omp-dash": "1" },
		body: JSON.stringify({ ...body, sessionId: ctx.sessionManager.getSessionId(), cwd: ctx.cwd }),
		signal: AbortSignal.timeout(1500),
	}).catch(() => {});
}

export default function agentDashboard(pi: Api): void {
	pi.on("session_start", (_e, ctx) => post(ctx, { event: "session_start" }));
	pi.on("input", (e, ctx) => {
		if (typeof e.text === "string") post(ctx, { event: "input", text: e.text });
	});
	pi.on("tool_execution_start", (e, ctx) => {
		if (e.toolName && e.toolName !== "todo") post(ctx, { event: "tool", toolName: e.toolName, args: e.args });
	});
	pi.on("tool_execution_end", (e, ctx) => {
		const phases = e.result?.details?.phases;
		if (e.toolName !== "todo" || !Array.isArray(phases)) return;
		// omp's todo tool result: `details.phases[].tasks[] = { content, status }`.
		const steps = (phases as Phase[]).flatMap(p => (p.tasks ?? []).map(t => ({ text: String(t.content ?? ""), status: t.status, phase: p.name })));
		post(ctx, { event: "todos", steps });
	});
	pi.on("agent_end", (_e, ctx) => post(ctx, { event: "agent_end" }));
	pi.on("session_shutdown", (_e, ctx) => post(ctx, { event: "shutdown" }));
}
