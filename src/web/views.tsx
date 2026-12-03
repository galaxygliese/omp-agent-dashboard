import { useState } from "react";
import { type Agent, type ExternalSession, type Host, LOCAL_HOST_ID, type Role, SERVICES, type ServerInfo, type State, type Task, type TaskStatus, workspaceOf } from "../shared/types";
import { api } from "./api";
import { HostForm, PasswordLogin, RoleForm } from "./forms";
import { duration } from "../shared/format";
import { ago, Frame, progressOf, RolePill, Spinner, StatusIcon, StepBar, StepGlyph, useClock } from "./ui";

const serviceLabel = (id: string): string => SERVICES.find(s => s.id === id)?.label ?? id;

function hostName(state: State, hostId: string): string {
	return hostId === LOCAL_HOST_ID ? "local" : (state.hosts.find(h => h.id === hostId)?.name ?? "?");
}

function AgentCard({
	state,
	agent,
	onOpenTask,
	onNewTask,
	onEdit,
}: {
	state: State;
	agent: Agent;
	onOpenTask: (id: string) => void;
	onNewTask: () => void;
	onEdit: () => void;
}) {
	const tasks = state.tasks.filter(t => t.agentId === agent.id);
	const current = tasks.find(t => t.status === "running");
	const queued = tasks.filter(t => t.status === "queued");
	const recent = tasks
		.filter(t => t.status !== "running" && t.status !== "queued")
		.sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))
		.slice(0, 3);
	const role = state.roles.find(r => r.id === agent.roleId);
	const focus = current ?? queued[0];
	const { done, total } = progressOf(current?.steps ?? []);
	const activeStep = current?.steps.find(s => s.status === "in_progress");
	const lastAct = current?.activity.at(-1);

	return (
		<Frame
			className={`agent-card ${current ? "busy" : ""}`}
			accent={agent.color}
			title={
				<span className="agent-title" onClick={() => focus && onOpenTask(focus.id)}>
					{current ? <Spinner color={agent.color} /> : <span className="idle-dot">○</span>} {focus ? focus.title : "idle"}
				</span>
			}
			right={queued.length > 0 ? <span className="dim">+{queued.length} queued</span> : undefined}
		>
			<div className="agent-head">
				<span className="agent-name" style={{ color: agent.color }}>
					{agent.name}
				</span>
				<RolePill role={role} />
			</div>
			<div className="agent-meta">
				<span>{serviceLabel(agent.service)}</span>
				<span className="sep">·</span>
				<span>{agent.hostId === LOCAL_HOST_ID ? "this Mac" : `ssh ${hostName(state, agent.hostId)}`}</span>
				<span className="sep">·</span>
				<span className={`path ${agent.cwd ? "" : "dim"}`} title={agent.cwd ? agent.cwd : `${workspaceOf(agent)} (default workspace)`}>
					{workspaceOf(agent)}
				</span>
				{agent.autonomy === "full" && <span className="badge warn">full auto</span>}
			</div>

			{current && (
				<div className="agent-progress" onClick={() => onOpenTask(current.id)}>
					<StepBar steps={current.steps} color={agent.color} />
					<div className="agent-now">
						{total > 0 && (
							<span className="dim">
								{done}/{total}
							</span>
						)}{" "}
						{activeStep ? (
							activeStep.text
						) : lastAct ? (
							<span className="dim">
								{lastAct.kind === "tool" ? `▸ ${lastAct.title} ${lastAct.detail ?? ""}` : lastAct.title}
							</span>
						) : (
							<span className="dim">starting…</span>
						)}
					</div>
					<div className="dim small">⏱ {duration(current.startedAt)}</div>
				</div>
			)}

			{recent.length > 0 && (
				<ul className="recent">
					{recent.map(t => (
						<li key={t.id} onClick={() => onOpenTask(t.id)}>
							<StatusIcon status={t.status} /> <span className="clip">{t.title}</span> <span className="dim small">{ago(t.endedAt)}</span>
						</li>
					))}
				</ul>
			)}

			<footer className="agent-foot">
				<button onClick={onNewTask}>+ Task</button>
				<button className="ghost" onClick={onEdit}>
					Edit
				</button>
			</footer>
		</Frame>
	);
}

export function AgentsView({
	state,
	onOpenTask,
	onNewTask,
	onEditAgent,
	onNewAgent,
}: {
	state: State;
	onOpenTask: (id: string) => void;
	onNewTask: (agentId: string) => void;
	onEditAgent: (agent: Agent) => void;
	onNewAgent: () => void;
}) {
	const [roleFilter, setRoleFilter] = useState<string>("");
	useClock(state.tasks.some(t => t.status === "running"));
	const agents = state.agents.filter(a => !roleFilter || a.roleId === roleFilter);
	return (
		<div className="view">
			<div className="toolbar">
				<div className="chips">
					<button className={`chip ${roleFilter === "" ? "on" : ""}`} onClick={() => setRoleFilter("")}>
						All {state.agents.length}
					</button>
					{state.roles
						.filter(r => state.agents.some(a => a.roleId === r.id))
						.map(r => (
							<button key={r.id} className={`chip ${roleFilter === r.id ? "on" : ""}`} style={{ "--chip": r.color } as React.CSSProperties} onClick={() => setRoleFilter(r.id)}>
								{r.glyph} {r.name} {state.agents.filter(a => a.roleId === r.id).length}
							</button>
						))}
				</div>
			</div>
			{state.agents.length === 0 ? (
				<div className="empty">
					<pre className="ascii">{`  ╭──────────────╮
  │  ◆  ◆  ◆  ◆  │
  ╰──────────────╯`}</pre>
					<h3>No agents yet</h3>
					<p className="muted">Create a team: a manager to plan, developers to build, a marketer to ship the story.</p>
					<button className="primary" onClick={onNewAgent}>
						+ Create your first agent
					</button>
				</div>
			) : (
				<div className="agent-grid">
					{agents.map(a => (
						<AgentCard key={a.id} state={state} agent={a} onOpenTask={onOpenTask} onNewTask={() => onNewTask(a.id)} onEdit={() => onEditAgent(a)} />
					))}
					<button className="add-card" onClick={onNewAgent}>
						+ New agent
					</button>
				</div>
			)}
		</div>
	);
}

const COLUMNS: { title: string; statuses: TaskStatus[] }[] = [
	{ title: "Queued", statuses: ["queued"] },
	{ title: "Running", statuses: ["running"] },
	{ title: "Done", statuses: ["done"] },
	{ title: "Failed", statuses: ["failed", "cancelled"] },
];

export function BoardView({ state, onOpenTask, selected }: { state: State; onOpenTask: (id: string) => void; selected?: string }) {
	useClock(state.tasks.some(t => t.status === "running"));
	const sortKey = (t: Task) => t.endedAt ?? t.startedAt ?? t.createdAt;
	return (
		<div className="view board">
			{COLUMNS.map(col => {
				const tasks = state.tasks.filter(t => col.statuses.includes(t.status)).sort((a, b) => sortKey(b) - sortKey(a));
				return (
					<div className="column" key={col.title}>
						<header className="column-head">
							{col.title} <span className="dim">{tasks.length}</span>
						</header>
						<div className="column-body">
							{tasks.slice(0, 100).map(t => {
								const agent = state.agents.find(a => a.id === t.agentId);
								const { done, total } = progressOf(t.steps);
								return (
									<div key={t.id} className={`ticket ${selected === t.id ? "selected" : ""}`} onClick={() => onOpenTask(t.id)} style={{ "--frame-accent": agent?.color } as React.CSSProperties}>
										<div className="ticket-title">
											<StatusIcon status={t.status} /> {t.title}
										</div>
										<div className="ticket-meta">
											<span style={{ color: agent?.color }}>{agent?.name ?? "deleted agent"}</span>
											{total > 0 && (
												<span className="dim">
													{done}/{total}
												</span>
											)}
											<span className="dim">{t.status === "running" ? duration(t.startedAt) : ago(t.endedAt ?? t.createdAt)}</span>
										</div>
										<StepBar steps={t.steps} color={agent?.color} />
									</div>
								);
							})}
						</div>
					</div>
				);
			})}
		</div>
	);
}

export function RolesView({ state }: { state: State }) {
	const [editing, setEditing] = useState<Role | "new" | undefined>();
	const [error, setError] = useState("");
	return (
		<div className="view">
			<div className="toolbar">
				<p className="muted">Roles become each agent's brief (appended to its system prompt). Roles that can delegate see the team and may propose subtasks.</p>
				<button className="primary" onClick={() => setEditing("new")}>
					+ New role
				</button>
			</div>
			{error && <div className="error-box">{error}</div>}
			<div className="role-grid">
				{state.roles.map(r => {
					const count = state.agents.filter(a => a.roleId === r.id).length;
					return (
						<Frame key={r.id} accent={r.color} title={<span style={{ color: r.color }}>{r.glyph} {r.name}</span>} right={<span className="dim">{count} agent{count === 1 ? "" : "s"}</span>}>
							<p className="role-desc">{r.description || <span className="dim">No description</span>}</p>
							<footer className="agent-foot">
								{r.delegates && <span className="badge">delegates</span>}
								<span className="spacer" />
								<button className="ghost" onClick={() => setEditing(r)}>
									Edit
								</button>
								<button
									className="ghost danger"
									onClick={() => {
										setError("");
										if (confirm(`Delete role ${r.name}?`)) api(`/api/roles/${r.id}`, "DELETE").catch(e => setError(e.message));
									}}
								>
									Delete
								</button>
							</footer>
						</Frame>
					);
				})}
			</div>
			{editing && <RoleForm role={editing === "new" ? undefined : editing} onClose={() => setEditing(undefined)} />}
		</div>
	);
}

function ServiceChips({ services }: { services?: string[] }) {
	if (!services) return <span className="dim">not probed</span>;
	return (
		<span className="chips inline">
			{SERVICES.map(s => (
				<span key={s.id} className={`chip small ${services.includes(s.id) ? "on" : "off"}`}>
					{services.includes(s.id) ? "✔" : "✘"} {s.label}
				</span>
			))}
		</span>
	);
}

export function HostsView({ state, info }: { state: State; info?: ServerInfo }) {
	const [editing, setEditing] = useState<Host | "new" | undefined>();
	const [testing, setTesting] = useState<string>("");
	const [error, setError] = useState("");
	const [loggingIn, setLoggingIn] = useState("");
	const test = async (h: Host) => {
		setTesting(h.id);
		try {
			await api(`/api/hosts/${h.id}/test`, "POST");
		} finally {
			setTesting("");
		}
	};
	return (
		<div className="view">
			<div className="toolbar">
				<p className="muted">Agents on SSH hosts run detached (nohup) and keep going if this Mac sleeps or the app quits; the dashboard re-attaches to their logs.</p>
				<button className="primary" onClick={() => setEditing("new")}>
					+ Add SSH host
				</button>
			</div>
			{error && <div className="error-box">{error}</div>}
			<div className="role-grid">
				<Frame title="⌂ This Mac" accent="var(--accent)" right={<span className="dim">local</span>}>
					<div className="host-line">
						<ServiceChips services={info?.localServices} />
					</div>
					<div className="dim small">{state.agents.filter(a => a.hostId === LOCAL_HOST_ID).length} agents</div>
				</Frame>
				{state.hosts.map(h => (
					<Frame
						key={h.id}
						accent={h.check ? (h.check.ok ? "var(--success)" : "var(--error)") : undefined}
						title={<>⇄ {h.name}</>}
						right={testing === h.id ? <Spinner /> : h.check ? <span className={h.check.ok ? "ok" : "err"}>{h.check.ok ? "✔ online" : "✘ offline"}</span> : undefined}
					>
						<div className="host-line mono">
							ssh {h.port ? `-p ${h.port} ` : ""}
							{h.identityFile ? `-i ${h.identityFile} ` : ""}
							{h.target}
						</div>
						<div className="host-line">
							<ServiceChips services={h.services} />
						</div>
						{h.check && (
							<div className={`small ${h.check.ok ? "dim" : "err"}`}>
								{h.check.message} · {ago(h.check.at)}
							</div>
						)}
						{loggingIn === h.id ? (
							<PasswordLogin host={h} onDone={() => setLoggingIn("")} onCancel={() => setLoggingIn("")} />
						) : (
							h.check?.ok === false && (
								<button className="link" onClick={() => setLoggingIn(h.id)}>
									⚿ Log in with password
								</button>
							)
						)}
						<footer className="agent-foot">
							<span className="dim small">{state.agents.filter(a => a.hostId === h.id).length} agents</span>
							<span className="spacer" />
							<button className="ghost" onClick={() => void test(h)} disabled={testing === h.id}>
								Test
							</button>
							<button className="ghost" onClick={() => setEditing(h)}>
								Edit
							</button>
							<button
								className="ghost danger"
								onClick={() => {
									setError("");
									if (confirm(`Remove host ${h.name}?`)) api(`/api/hosts/${h.id}`, "DELETE").catch(e => setError(e.message));
								}}
							>
								Remove
							</button>
						</footer>
					</Frame>
				))}
			</div>
			{editing && <HostForm host={editing === "new" ? undefined : editing} onClose={() => setEditing(undefined)} />}
		</div>
	);
}

const EXT_STATUS: Record<ExternalSession["status"], string> = { running: "running", idle: "idle", waiting: "needs input", ended: "ended" };

export function LiveView({ state }: { state: State }) {
	useClock(true);
	const sessions = [...state.external].sort((a, b) => b.updatedAt - a.updatedAt);
	return (
		<div className="view">
			<div className="toolbar">
				<p className="muted">Interactive Claude Code and omp sessions on this Mac, reported by the agent-dashboard plugin hooks.</p>
				{sessions.some(s => s.status === "ended") && (
					<button className="ghost" onClick={() => void api("/api/external", "DELETE")}>
						Clear ended
					</button>
				)}
			</div>
			{sessions.length === 0 ? (
				<div className="empty">
					<h3>No live sessions</h3>
					<p className="muted">Install the plugin to see your terminal sessions here:</p>
					<pre className="code">{`claude plugin marketplace add galaxygliese/omp-agent-dashboard
claude plugin install agent-dashboard@omp-agent-dashboard

omp plugin marketplace add galaxygliese/omp-agent-dashboard
omp plugin install agent-dashboard@omp-agent-dashboard`}</pre>
				</div>
			) : (
				<div className="agent-grid">
					{sessions.map(s => (
						<Frame
							key={s.id}
							className={`agent-card ${s.status}`}
							accent={s.status === "running" ? "var(--accent)" : s.status === "waiting" ? "var(--warning)" : undefined}
							title={
								<>
									{s.status === "running" ? <Spinner /> : <span className="idle-dot">{s.status === "ended" ? "⊘" : "○"}</span>} {s.title}
								</>
							}
							right={<span className={`badge ext-${s.status}`}>{EXT_STATUS[s.status]}</span>}
						>
							<div className="agent-meta">
								<span>{serviceLabel(s.service)}</span>
								<span className="sep">·</span>
								<span className="path">{s.cwd}</span>
								<span className="sep">·</span>
								<span className="dim">{ago(s.updatedAt)}</span>
							</div>
							{s.steps.length > 0 && (
								<>
									<StepBar steps={s.steps} />
									<ol className="steps compact">
										{s.steps.slice(0, 6).map((st, i) => (
											<li key={i} className={`step ${st.status}`}>
												<StepGlyph status={st.status} /> <span>{st.text}</span>
											</li>
										))}
									</ol>
								</>
							)}
							<div className="activity compact">
								{s.activity.slice(-4).map((a, i) => (
									<div key={i} className={`act act-${a.kind}`}>
										<span className="act-body">{a.kind === "tool" ? <><span className="act-tool">▸ {a.title}</span> <span className="act-detail">{a.detail}</span></> : <span className="act-text">{a.title}</span>}</span>
									</div>
								))}
							</div>
							<footer className="agent-foot">
								<span className="dim small">{s.sessionId.slice(0, 8)}</span>
								<span className="spacer" />
								<button className="ghost" onClick={() => void api(`/api/external/${encodeURIComponent(s.id)}`, "DELETE")}>
									Dismiss
								</button>
							</footer>
						</Frame>
					))}
				</div>
			)}
		</div>
	);
}
