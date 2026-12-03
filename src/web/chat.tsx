import { useEffect, useRef, useState } from "react";
import { LOCAL_HOST_ID, type ResultPage, resultChat, SERVICES, type State, type Task } from "../shared/types";
import { api } from "./api";
import { Markdown } from "./markdown";
import { progressOf, RolePill, StatusIcon } from "./ui";

export const isActive = (t: Task): boolean => t.status === "running" || t.status === "queued";

/** What omp ("requires approval but no interactive UI") and Claude Code ("…haven't granted it yet") log when a headless run is refused a tool. */
const APPROVAL_REFUSED = /requires approval|haven't granted it yet/i;

/**
 * A Safe agent's finished run that was refused a tool needing approval (shell, scripts, sub-agents): background
 * runs can't ask, so it can never get them. Says so and offers Full autonomy, after an explicit confirm.
 */
export function ApprovalHint({ task, state }: { task: Task; state: State }) {
	const agent = state.agents.find(a => a.id === task.agentId);
	if (agent?.autonomy !== "safe" || isActive(task)) return null;
	if (![task.result, task.error, ...task.activity.map(a => a.detail)].some(s => s && APPROVAL_REFUSED.test(s))) return null;
	const host = agent.hostId === LOCAL_HOST_ID ? "this Mac" : (state.hosts.find(h => h.id === agent.hostId)?.name ?? "its host");
	const allow = () => {
		if (!confirm(`Switch ${agent.name} to Full autonomy?\n\nIt will run shell commands, scripts and sub-agents on ${host} without asking.`)) return;
		api(`/api/agents/${agent.id}`, "PATCH", { autonomy: "full" }).catch(err => alert(err instanceof Error ? err.message : String(err)));
	};
	return (
		<div className="approval-hint">
			<span>
				⚠ {agent.name} is in <b>Safe</b> mode: commands that need approval (shell, scripts, sub-agents) are refused, because background runs can't ask you. Switch it to <b>Full</b>, then reply to
				continue.
			</span>
			<button type="button" onClick={allow}>
				Switch to Full
			</button>
		</div>
	);
}

export function PageChips({ pages, onOpen }: { pages: ResultPage[]; onOpen: (id: string) => void }) {
	return (
		<div className="chips result-pages">
			{pages.map(p => (
				<button key={p.id} className="chip" onClick={() => onOpen(p.id)} title={p.path ?? "Final answer"}>
					{p.kind === "file" ? "▤" : "◆"} {p.title}
				</button>
			))}
		</div>
	);
}

/** Conversation turns, oldest first: the user's message, then the agent's reply or live progress. */
export function Thread({
	turns,
	state,
	current,
	onSelectTurn,
	onOpenResult,
}: {
	turns: Task[];
	state: State;
	/** Highlighted turn (the one the task panel shows). */
	current?: string;
	onSelectTurn: (id: string) => void;
	onOpenResult: (id: string) => void;
}) {
	return (
		<ol className="thread">
			{turns.map(t => {
				const agent = state.agents.find(a => a.id === t.agentId);
				const pages = state.results.filter(r => r.taskId === t.id);
				const p = progressOf(t.steps);
				const last = t.status === "running" ? t.activity.at(-1)?.title : undefined;
				return (
					<li key={t.id} className={`turn ${t.id === current ? "on" : ""}`}>
						<button className="turn-prompt" onClick={() => onSelectTurn(t.id)} title="Show this turn's plan and activity">
							<span className="turn-who">
								You{t.background && <span className="turn-tag">background</span>}
							</span>
							<span className="turn-text">{t.prompt}</span>
						</button>
						<div className="turn-reply">
							<span className="turn-who" style={{ color: agent?.color }}>
								{agent?.name ?? "deleted agent"}
							</span>
							{t.error ? (
								<pre className="result err">{t.error}</pre>
							) : t.result ? (
								<div className="result-md">
									<Markdown text={t.result} />
								</div>
							) : (
								<span className="muted small turn-status">
									<StatusIcon status={t.status} />{" "}
									{t.status === "queued" ? "Waiting for the agent…" : t.status === "running" ? `Working…${p.total ? ` ${p.done}/${p.total}` : ""}` : "No reply."}
									{last && <span className="dim"> · {last}</span>}
								</span>
							)}
							{pages.length > 0 && <PageChips pages={pages} onOpen={onOpenResult} />}
							<ApprovalHint task={t} state={state} />
						</div>
					</li>
				);
			})}
		</ol>
	);
}

/**
 * Chat under a result page. Messages go to the agent that wrote it by default, continuing its session;
 * another agent gets the page's text with its first message. A foreground reply holds the composer;
 * Background messages queue behind it and the chat does not wait for them.
 */
export function ResultChat({
	page,
	state,
	onOpenTask,
	onOpenResult,
}: {
	page: ResultPage;
	state: State;
	onOpenTask: (id: string) => void;
	onOpenResult: (id: string) => void;
}) {
	const [agentId, setAgentId] = useState(() => (state.agents.some(a => a.id === page.agentId) ? page.agentId : (state.agents[0]?.id ?? "")));
	const [background, setBackground] = useState(false);
	const [text, setText] = useState("");
	const [sending, setSending] = useState(false);
	const [error, setError] = useState("");
	const chat = resultChat(state.tasks, page);
	const turns = chat.filter(t => t.id !== page.taskId);

	// Follow new messages, but leave the reader where it is when the page opens.
	const end = useRef<HTMLDivElement>(null);
	const seen = useRef(turns.length);
	useEffect(() => {
		if (turns.length > seen.current) end.current?.scrollIntoView({ behavior: "smooth", block: "end" });
		seen.current = turns.length;
	}, [turns.length]);

	if (state.agents.length === 0) return null;
	const agent = state.agents.find(a => a.id === agentId);
	const resumes = SERVICES.find(s => s.id === agent?.service)?.supportsResume && chat.some(t => t.agentId === agentId && t.sessionId);
	const replying = turns.some(t => isActive(t) && !t.background);
	const held = replying && !background;
	const send = () => {
		if (!agent || held || sending || !text.trim()) return;
		setSending(true);
		setError("");
		api<Task>(`/api/results/${page.id}/chat`, "POST", { prompt: text, agentId, background })
			.then(() => setText(""))
			.catch(err => setError(err instanceof Error ? err.message : String(err)))
			.finally(() => setSending(false));
	};

	return (
		<section className="result-chat">
			<h2>
				Chat <span className="dim">{turns.length ? `${turns.length} message${turns.length === 1 ? "" : "s"}` : "about this result"}</span>
			</h2>
			{turns.length > 0 && <Thread turns={turns} state={state} onSelectTurn={onOpenTask} onOpenResult={onOpenResult} />}
			{error && <div className="error-box">{error}</div>}
			<form
				className="followup chat-form"
				onSubmit={e => {
					e.preventDefault();
					send();
				}}
			>
				<textarea
					rows={3}
					value={text}
					onChange={e => setText(e.target.value)}
					placeholder={held ? `${agent?.name ?? "The agent"} is replying… turn on Background to queue another message.` : `Ask ${agent?.name ?? "an agent"} about this result… (⌘↵)`}
					onKeyDown={e => {
						if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send();
					}}
				/>
				<footer className="form-foot chat-opts">
					<label className="chat-agent">
						<span className="muted">To</span>
						<select value={agentId} onChange={e => setAgentId(e.target.value)}>
							{state.agents.map(a => (
								<option key={a.id} value={a.id}>
									{a.name} — {state.roles.find(r => r.id === a.roleId)?.name ?? "no role"}
									{a.id === page.agentId ? " · wrote this" : ""}
								</option>
							))}
						</select>
						<RolePill role={state.roles.find(r => r.id === agent?.roleId)} />
					</label>
					<label className="chat-bg" title="Queue the message as a task; the chat does not wait for its reply, which appears here when it is done.">
						<input type="checkbox" checked={background} onChange={e => setBackground(e.target.checked)} />
						Background
					</label>
					<small className="muted">{resumes ? `continues ${agent?.name}'s session` : `${agent?.name} gets this result as context`}</small>
					<span className="spacer" />
					<button type="submit" className="primary" disabled={held || sending || !text.trim()}>
						{sending ? "Sending…" : held ? "Replying…" : "Send"}
					</button>
				</footer>
			</form>
			<div ref={end} />
		</section>
	);
}
