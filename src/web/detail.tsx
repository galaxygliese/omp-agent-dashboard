import { useEffect, useRef, useState } from "react";
import { type Activity, LOCAL_HOST_ID, SERVICES, type State, type Task } from "../shared/types";
import { api } from "./api";
import { duration, fmtCost, fmtTokens } from "../shared/format";
import { Markdown } from "./markdown";
import { Frame, Modal, progressOf, StatusIcon, StepBar, StepGlyph, useClock } from "./ui";

function ActivityRow({ a }: { a: Activity }) {
	const time = new Date(a.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
	return (
		<div className={`act act-${a.kind}`}>
			<span className="act-time">{time}</span>
			{a.kind === "tool" ? (
				<span className="act-body">
					<span className="act-tool">▸ {a.title}</span> {a.detail && <span className="act-detail">{a.detail}</span>}
				</span>
			) : (
				<span className="act-body">
					{a.kind === "error" && <span className="act-err">✘ </span>}
					{a.kind === "result" && <span className="act-ok">✔ </span>}
					<span className="act-text">{a.title}</span>
					{a.detail && <span className="act-detail block">{a.detail}</span>}
				</span>
			)}
		</div>
	);
}

export function TaskDetail({
	state,
	taskId,
	onSelect,
	onOpenResult,
	onClose,
}: {
	state: State;
	taskId: string;
	onSelect: (id: string) => void;
	onOpenResult: (id: string) => void;
	onClose: () => void;
}) {
	const task = state.tasks.find(t => t.id === taskId);
	const [full, setFull] = useState<Activity[] | undefined>();
	const [followUp, setFollowUp] = useState("");
	const [sending, setSending] = useState(false);
	const [log, setLog] = useState<string | undefined>();
	const [error, setError] = useState("");
	useClock(task?.status === "running");
	useEffect(() => {
		setFull(undefined);
		setError("");
		setFollowUp("");
	}, [taskId]);
	// Follow the live tail unless the user scrolled up to read history.
	const activityRef = useRef<HTMLDivElement>(null);
	const lastAt = task?.activity.at(-1)?.at;
	useEffect(() => {
		const el = activityRef.current;
		if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 120) el.scrollTop = el.scrollHeight;
	}, [lastAt, taskId, full]);

	if (!task) return null;
	const agent = state.agents.find(a => a.id === task.agentId);
	const role = state.roles.find(r => r.id === agent?.roleId);
	const host = agent?.hostId === LOCAL_HOST_ID ? "local" : state.hosts.find(h => h.id === agent?.hostId)?.name;
	const children = state.tasks.filter(t => t.parentTaskId === task.id);
	const parent = task.parentTaskId ? state.tasks.find(t => t.id === task.parentTaskId) : undefined;
	const { done, total } = progressOf(task.steps);
	const activity = full && full.length >= task.activity.length ? full : task.activity;
	const finished = task.status !== "running" && task.status !== "queued";
	const resumable = SERVICES.find(s => s.id === agent?.service)?.supportsResume && task.sessionId && finished;
	const pages = state.results.filter(r => r.taskId === task.id);

	const act = async (fn: () => Promise<unknown>) => {
		setError("");
		try {
			await fn();
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		}
	};
	const sendFollowUp = () => {
		if (!task || sending || !followUp.trim()) return;
		setSending(true);
		void act(async () => {
			const next = await api<Task>(`/api/tasks/${task.id}/followup`, "POST", { prompt: followUp });
			setFollowUp("");
			onSelect(next.id);
		}).finally(() => setSending(false));
	};
	let phase: string | undefined;

	return (
		<aside className="detail">
			<header className="detail-head">
				<div className="detail-title">
					<StatusIcon status={task.status} />
					<h2>{task.title}</h2>
				</div>
				<button className="ghost" onClick={onClose} aria-label="Close">
					✕
				</button>
			</header>
			<div className="detail-meta">
				{agent && (
					<span className="pill" style={{ "--pill": agent.color } as React.CSSProperties}>
						● {agent.name}
					</span>
				)}
				{role && (
					<span className="pill" style={{ "--pill": role.color } as React.CSSProperties}>
						{role.glyph} {role.name}
					</span>
				)}
				<span className="dim">
					{agent?.service}@{host}
				</span>
				<span className={`badge s-${task.status}`}>{task.status}</span>
				{task.startedAt && <span className="dim">⏱ {duration(task.startedAt, task.endedAt)}</span>}
				{fmtCost(task.costUsd) && <span className="dim">{fmtCost(task.costUsd)}</span>}
				{fmtTokens(task.tokens) && <span className="dim">{fmtTokens(task.tokens)}</span>}
			</div>
			<div className="detail-actions">
				{!finished && (
					<button className="danger" onClick={() => act(() => api(`/api/tasks/${task.id}/cancel`, "POST"))}>
						Cancel
					</button>
				)}
				{finished && (
					<button onClick={() => act(async () => onSelect((await api<Task>(`/api/tasks/${task.id}/retry`, "POST")).id))}>↻ Run again</button>
				)}
				{task.run && <button onClick={() => act(async () => setLog(await (await fetch(`/api/tasks/${task.id}/log`)).text()))}>Raw log</button>}
				{finished && (
					<button
						className="ghost danger"
						onClick={() =>
							confirm("Delete this task and its run files?") &&
							act(async () => {
								await api(`/api/tasks/${task.id}`, "DELETE");
								onClose();
							})
						}
					>
						Delete
					</button>
				)}
			</div>
			{error && <div className="error-box">{error}</div>}

			{parent && (
				<button className="link" onClick={() => onSelect(parent.id)}>
					↖ from: {parent.title}
				</button>
			)}

			<Frame title={<>Plan {total > 0 && <span className="dim">{done}/{total}</span>}</>} right={<StepBar steps={task.steps} color={agent?.color} />}>
				{task.steps.length === 0 ? (
					<p className="muted small">{task.status === "queued" ? "Waiting for the agent to be free…" : "No plan reported yet. Steps appear when the agent uses its todo tool."}</p>
				) : (
					<ol className="steps">
						{task.steps.map((s, i) => {
							const showPhase = s.phase && s.phase !== phase;
							phase = s.phase;
							return (
								<li key={i} className={`step ${s.status}`}>
									{showPhase && <div className="phase">{s.phase}</div>}
									<StepGlyph status={s.status} /> <span>{s.text}</span>
								</li>
							);
						})}
					</ol>
				)}
			</Frame>

			{task.dispatch && task.dispatch.length > 0 && (
				<Frame title="Delegation plan" accent="var(--magenta)" right={task.dispatched ? <span className="dim">dispatched</span> : undefined}>
					<ul className="dispatch">
						{task.dispatch.map((d, i) => {
							const known = state.agents.some(a => a.name.toLowerCase().startsWith(d.agent.toLowerCase()));
							return (
								<li key={i}>
									<span className={known ? "accent" : "err"}>→ {d.agent}</span> <b>{d.title}</b>
									<div className="dim small clamp">{d.prompt}</div>
								</li>
							);
						})}
					</ul>
					{!task.dispatched && (
						<button className="primary" onClick={() => act(() => api(`/api/tasks/${task.id}/dispatch`, "POST"))}>
							Dispatch {task.dispatch.length} task{task.dispatch.length > 1 ? "s" : ""}
						</button>
					)}
				</Frame>
			)}

			{children.length > 0 && (
				<Frame title={`Subtasks ${children.filter(c => c.status === "done").length}/${children.length}`}>
					<ul className="subtasks">
						{children.map(c => {
							const a = state.agents.find(x => x.id === c.agentId);
							return (
								<li key={c.id} onClick={() => onSelect(c.id)}>
									<StatusIcon status={c.status} /> <span>{c.title}</span> <span style={{ color: a?.color }} className="small">
										{a?.name}
									</span>
									<StepBar steps={c.steps} color={a?.color} />
								</li>
							);
						})}
					</ul>
				</Frame>
			)}

			{task.error && (
				<Frame title="Error" accent="var(--error)">
					<pre className="result">{task.error}</pre>
				</Frame>
			)}
			{!task.error && task.result && (
				<Frame title="Result" accent="var(--success)" right={pages.length > 0 ? <span className="dim">{pages.length} in Results</span> : undefined}>
					<div className="result-md">
						<Markdown text={task.result} />
					</div>
					{pages.length > 0 && (
						<div className="chips result-pages">
							{pages.map(p => (
								<button key={p.id} className="chip" onClick={() => onOpenResult(p.id)} title={p.path ?? "Final answer"}>
									{p.kind === "file" ? "▤" : "◆"} {p.title}
								</button>
							))}
						</div>
					)}
				</Frame>
			)}

			{resumable && (
				<Frame title={`Follow up with ${agent?.name ?? "this agent"} · same session`}>
					<form
						className="followup"
						onSubmit={e => {
							e.preventDefault();
							sendFollowUp();
						}}
					>
						<textarea
							rows={3}
							value={followUp}
							onChange={e => setFollowUp(e.target.value)}
							placeholder="Ask for changes, next steps… (⌘↵)"
							onKeyDown={e => {
								if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) sendFollowUp();
							}}
						/>
						<footer className="form-foot">
							<small className="muted">Resumes the same session · ⌘↵ to send</small>
							<span className="spacer" />
							<button type="submit" className="primary" disabled={sending || !followUp.trim()}>
								{sending ? "Sending…" : "Send follow-up"}
							</button>
						</footer>
					</form>
				</Frame>
			)}

			<Frame
				title={<>Activity <span className="dim">{task.activityCount}</span></>}
				right={
					task.activityCount > activity.length ? (
						<button className="link" onClick={() => act(async () => setFull((await api<Task>(`/api/tasks/${task.id}`)).activity))}>
							show all
						</button>
					) : undefined
				}
			>
				<div className="activity" ref={activityRef}>
					{activity.length === 0 ? <p className="muted small">Nothing yet.</p> : activity.map((a, i) => <ActivityRow key={i} a={a} />)}
				</div>
			</Frame>

			<details className="prompt">
				<summary>Prompt</summary>
				<pre>{task.prompt}</pre>
			</details>

			{log !== undefined && (
				<Modal title={`Raw log · ${task.title}`} onClose={() => setLog(undefined)} wide>
					<pre className="rawlog">{log || "(empty)"}</pre>
				</Modal>
			)}
		</aside>
	);
}
