import { duration, fmtCost, fmtTokens } from "../shared/format";
import { type ExternalSession, LOCAL_HOST_ID, type NotifyEvent, SERVICES, type SlackSettings, type Task } from "../shared/types";
import type { Store } from "./store";

type Delivery = NonNullable<SlackSettings["last"]>;

interface SlackMessage {
	/** Plain fallback shown in push notifications. */
	text: string;
	blocks: object[];
}

/** Slack mrkdwn reserves `&`, `<` and `>`; everything user- or agent-written goes through this. */
const esc = (s: string): string => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const section = (text: string): object => ({ type: "section", text: { type: "mrkdwn", text } });
const context = (parts: string[]): object => ({ type: "context", elements: [{ type: "mrkdwn", text: esc(parts.filter(Boolean).join("  ·  ")) }] });
const serviceLabel = (id: string): string => SERVICES.find(s => s.id === id)?.label ?? id;

async function deliver(store: Store, message: SlackMessage): Promise<Delivery> {
	const slack = store.state.settings.slack;
	let last: Delivery;
	try {
		const res = await fetch(slack.webhookUrl, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(message),
			signal: AbortSignal.timeout(10_000),
		});
		const reply = (await res.text()).trim();
		last = res.ok ? { ok: true, at: Date.now(), message: "delivered" } : { ok: false, at: Date.now(), message: `HTTP ${res.status}${reply ? ` ${clip(reply, 200)}` : ""}` };
	} catch (err) {
		last = { ok: false, at: Date.now(), message: err instanceof Error ? err.message : String(err) };
	}
	if (!last.ok) console.error(`slack: ${last.message}`);
	slack.last = last;
	store.changed();
	return last;
}

const wants = (store: Store, event: NotifyEvent): boolean => {
	const { webhookUrl, events } = store.state.settings.slack;
	return webhookUrl !== "" && events.includes(event);
};

function taskMessage(store: Store, task: Task): SlackMessage {
	const { agents, roles, hosts } = store.state;
	const agent = agents.find(a => a.id === task.agentId);
	const role = roles.find(r => r.id === agent?.roleId);
	const host = !agent ? "" : agent.hostId === LOCAL_HOST_ID ? "this Mac" : (hosts.find(h => h.id === agent.hostId)?.name ?? "");
	const who = agent?.name ?? "An agent";
	const done = task.status === "done";
	const completed = task.steps.filter(s => s.status === "completed").length;
	const blocks = [section(`${done ? ":white_check_mark:" : ":x:"} *${esc(who)}* ${done ? "finished" : "failed"} *${esc(task.title)}*`)];
	const body = (done ? task.result : task.error)?.trim();
	if (body) {
		const text = esc(clip(body, 1500));
		blocks.push(section(done ? text.replace(/^/gm, "> ") : `\`\`\`${text}\`\`\``));
	}
	if (task.dispatch?.length && !task.dispatched) {
		const targets = [...new Set(task.dispatch.map(d => d.agent))].join(", ");
		blocks.push(section(`:arrow_right: Proposes ${task.dispatch.length} subtask${task.dispatch.length > 1 ? "s" : ""} for ${esc(targets)}. Dispatch them from the dashboard.`));
	}
	blocks.push(
		context([
			role ? `${role.glyph} ${role.name}` : "",
			agent ? serviceLabel(agent.service) : "",
			host,
			task.steps.length ? `${completed}/${task.steps.length} steps` : "",
			duration(task.startedAt, task.endedAt),
			fmtCost(task.costUsd),
			fmtTokens(task.tokens),
		]),
	);
	return { text: esc(`${done ? "✔" : "✘"} ${who} ${done ? "finished" : "failed"}: ${task.title}`), blocks };
}

/** Posts a finished or failed task, if the webhook subscribes to that outcome. */
export function notifyTask(store: Store, task: Task): void {
	if ((task.status === "done" || task.status === "failed") && wants(store, task.status)) void deliver(store, taskMessage(store, task));
}

/** Posts a live (plugin-reported) session that is blocked on the user. */
export function notifyWaiting(store: Store, session: ExternalSession, message: string): void {
	if (!wants(store, "waiting")) return;
	const service = serviceLabel(session.service);
	void deliver(store, {
		text: esc(`✋ ${service} needs input: ${session.title}`),
		blocks: [
			section(`:raised_hand: *${esc(service)}* needs input · *${esc(session.title)}*`),
			section(esc(clip(message, 1500))),
			context([session.cwd, `session ${session.sessionId.slice(0, 8)}`]),
		],
	});
}

export function sendTestMessage(store: Store): Promise<Delivery> {
	return deliver(store, {
		text: "OMP Agent Dashboard is connected",
		blocks: [section(":large_blue_diamond: *OMP Agent Dashboard* is connected. Task results will be posted here.")],
	});
}
