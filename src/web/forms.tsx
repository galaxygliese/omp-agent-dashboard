import { type FormEvent, useEffect, useState } from "react";
import { AGENT_COLORS } from "../shared/names";
import { type Agent, type Autonomy, type Host, LOCAL_HOST_ID, type Role, type ServerInfo, SERVICES, type ServiceId, type State, workspaceOf } from "../shared/types";
import { api } from "./api";
import { Modal, RolePill, Spinner } from "./ui";

const MODEL_HINT: Record<ServiceId, string> = {
	claude: "default · e.g. sonnet, opus",
	codex: "default · e.g. gpt-5-codex",
	omp: "default · e.g. opus, openai/gpt-5.2",
};

function useSubmit(onDone: () => void) {
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const run = async (fn: () => Promise<unknown>) => {
		setBusy(true);
		setError("");
		try {
			await fn();
			onDone();
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};
	return { error, busy, run };
}

export function availableServices(hostId: string, state: State, info: ServerInfo | undefined): ServiceId[] | undefined {
	if (hostId === LOCAL_HOST_ID) return info?.localServices;
	return state.hosts.find(h => h.id === hostId)?.services;
}

interface DirListing {
	path: string;
	home: string;
	dirs: string[];
}

/** Paths under the host's home are stored as `~/…` so they survive a different home location. */
const tildify = (path: string, home: string): string => (path === home ? "~" : path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path);

/**
 * Password prompt for an SSH host that has no key login, like Terminal or VS Code ask. The server logs in once and
 * keeps the session open for every later command; "remember" also installs the dashboard's key so it never asks again.
 * Not a <form>: it also sits inside the agent form (folder browser), and forms can't nest.
 */
export function PasswordLogin({ host, onDone, onCancel }: { host: Host; onDone: () => void; onCancel?: () => void }) {
	const [password, setPassword] = useState("");
	const [remember, setRemember] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const submit = () => {
		if (!password || busy) return;
		setBusy(true);
		setError("");
		api(`/api/hosts/${host.id}/password`, "POST", { password, remember })
			.then(onDone)
			.catch(err => {
				setError(err instanceof Error ? err.message : String(err));
				setBusy(false);
			});
	};
	return (
		<div className="password-login">
			<input
				type="password"
				autoFocus
				autoComplete="current-password"
				value={password}
				onChange={e => setPassword(e.target.value)}
				onKeyDown={e => {
					if (e.key === "Enter") {
						e.preventDefault();
						submit();
					} else if (e.key === "Escape") onCancel?.();
				}}
				placeholder={`Password for ${host.target}`}
				disabled={busy}
			/>
			<button type="button" className="primary" onClick={submit} disabled={busy || !password}>
				{busy ? "Connecting…" : "Connect"}
			</button>
			{onCancel && (
				<button type="button" className="ghost" onClick={onCancel} disabled={busy}>
					Cancel
				</button>
			)}
			<label className="password-remember">
				<input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} disabled={busy} />
				Remember on this Mac (installs a key on the host, so the app never asks again)
			</label>
			{error && <div className="err small">{error}</div>}
			<small className="dim">Stays connected until the network drops or the host restarts, like a Terminal session. The password is not saved.</small>
		</div>
	);
}

/** Folder browser for the agent's host (local or over SSH). */
function DirBrowser({ host, hostId, start, onPick, onCancel }: { host?: Host; hostId: string; start: string; onPick: (path: string) => void; onCancel: () => void }) {
	const [listing, setListing] = useState<DirListing>();
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState("");
	const open = async (path: string) => {
		setLoading(true);
		setError("");
		try {
			setListing(await api<DirListing>(`/api/hosts/${hostId}/dirs?path=${encodeURIComponent(path)}`));
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setLoading(false);
		}
	};
	// biome-ignore lint/correctness/useExhaustiveDependencies: load once; the parent remounts on host change
	useEffect(() => {
		void open(start);
	}, []);
	const shown = listing ? tildify(listing.path, listing.home) : start;
	const parent = listing && listing.path !== "/" ? listing.path.replace(/\/[^/]+$/, "") || "/" : undefined;
	const child = (name: string) => `${listing?.path === "/" ? "" : listing?.path}/${name}`;
	return (
		<div className="dir-browser">
			<div className="dir-path">
				<button type="button" className="ghost" onClick={() => void open("~")} title="Home folder">
					⌂
				</button>
				<span className="path">{shown}</span>
				{loading && <Spinner />}
			</div>
			{error && <div className="error-box">{error}</div>}
			{host && /Permission denied|Host key verification failed/.test(error) && <PasswordLogin host={host} onDone={() => void open(listing?.path ?? start)} />}
			<ul className="dir-list">
				{parent && (
					<li>
						<button type="button" onClick={() => void open(parent)}>
							../
						</button>
					</li>
				)}
				{listing?.dirs.map(d => (
					<li key={d}>
						<button type="button" onClick={() => void open(child(d))}>
							{d}/
						</button>
					</li>
				))}
				{listing && listing.dirs.length === 0 && <li className="dim">no subfolders</li>}
			</ul>
			<div className="row">
				<span className="spacer" />
				<button type="button" className="ghost" onClick={onCancel}>
					Cancel
				</button>
				<button type="button" className="primary" disabled={!listing || loading} onClick={() => listing && onPick(tildify(listing.path, listing.home))}>
					Use this folder
				</button>
			</div>
		</div>
	);
}

export function AgentForm({ state, info, agent, onClose }: { state: State; info?: ServerInfo; agent?: Agent; onClose: () => void }) {
	const [name, setName] = useState(agent?.name ?? "");
	const [roleId, setRoleId] = useState(agent?.roleId ?? "dev");
	const [service, setService] = useState<ServiceId>(agent?.service ?? info?.localServices[0] ?? "claude");
	const [hostId, setHostId] = useState(agent?.hostId ?? LOCAL_HOST_ID);
	const [cwd, setCwd] = useState(agent?.cwd ?? "");
	const [browsing, setBrowsing] = useState(false);
	const [model, setModel] = useState(agent?.model ?? "");
	const [autonomy, setAutonomy] = useState<Autonomy>(agent?.autonomy ?? "safe");
	const [color, setColor] = useState(agent?.color ?? "");
	const [suggestions, setSuggestions] = useState<string[]>([]);
	const { error, busy, run } = useSubmit(onClose);

	const suggest = async (fill: boolean) => {
		const names = await api<string[]>(`/api/names?role=${encodeURIComponent(roleId)}&n=6`);
		setSuggestions(names);
		if (fill && names[0]) setName(names[0]);
	};
	// biome-ignore lint/correctness/useExhaustiveDependencies: refresh suggestions when the role theme changes
	useEffect(() => {
		void suggest(!agent && !name);
	}, [roleId]);

	const avail = availableServices(hostId, state, info);
	const submit = (e: FormEvent) => {
		e.preventDefault();
		const body = { name, roleId, service, hostId, cwd, model, autonomy, ...(color ? { color } : {}) };
		void run(() => (agent ? api(`/api/agents/${agent.id}`, "PATCH", body) : api("/api/agents", "POST", body)));
	};
	const remove = () => {
		if (agent && confirm(`Delete ${agent.name} and its task history?`)) void run(() => api(`/api/agents/${agent.id}`, "DELETE"));
	};

	return (
		<Modal title={agent ? `Edit ${agent.name}` : "New agent"} onClose={onClose}>
			<form onSubmit={submit} className="form">
				<label>
					<span>Name</span>
					<div className="row">
						<input value={name} onChange={e => setName(e.target.value)} placeholder="Generated if empty" autoFocus />
						<button type="button" className="ghost" onClick={() => void suggest(true)} title="Generate a name">
							⟳ generate
						</button>
					</div>
					{suggestions.length > 0 && (
						<div className="chips">
							{suggestions.map(s => (
								<button type="button" key={s} className={`chip ${s === name ? "on" : ""}`} onClick={() => setName(s)}>
									{s}
								</button>
							))}
						</div>
					)}
				</label>
				<label>
					<span>Role</span>
					<div className="chips">
						{state.roles.map(r => (
							<button type="button" key={r.id} className={`chip role ${r.id === roleId ? "on" : ""}`} style={{ "--chip": r.color } as React.CSSProperties} onClick={() => setRoleId(r.id)} title={r.description}>
								{r.glyph} {r.name}
							</button>
						))}
					</div>
					<small className="muted">{state.roles.find(r => r.id === roleId)?.description}</small>
				</label>
				<div className="grid2">
					<label>
						<span>Host</span>
						<select value={hostId} onChange={e => setHostId(e.target.value)}>
							<option value={LOCAL_HOST_ID}>This Mac (local)</option>
							{state.hosts.map(h => (
								<option key={h.id} value={h.id}>
									ssh · {h.name}
								</option>
							))}
						</select>
					</label>
					<label>
						<span>Service</span>
						<div className="segmented">
							{SERVICES.map(s => (
								<button type="button" key={s.id} className={s.id === service ? "on" : ""} onClick={() => setService(s.id)} title={avail && !avail.includes(s.id) ? `${s.bin} not found on this host` : s.label}>
									{s.label}
									{avail && !avail.includes(s.id) && <span className="warn-dot">!</span>}
								</button>
							))}
						</div>
					</label>
				</div>
				<label>
					<span>Workspace · optional</span>
					<div className="row">
						<input value={cwd} onChange={e => setCwd(e.target.value)} placeholder={agent ? workspaceOf({ id: agent.id, cwd: "" }) : "~/.omp-dash/workspaces/<agent id>"} spellCheck={false} />
						<button type="button" className="ghost" onClick={() => setBrowsing(b => !b)}>
							Browse…
						</button>
					</div>
					<small className="muted">{cwd.trim() ? "The agent works in this folder on its host; it must exist." : "Empty: the agent gets its own folder, created on its host at the first run."}</small>
				</label>
				{browsing && (
					<DirBrowser
						key={hostId}
						host={state.hosts.find(h => h.id === hostId)}
						hostId={hostId}
						start={cwd.trim() || "~"}
						onPick={path => {
							setCwd(path);
							setBrowsing(false);
						}}
						onCancel={() => setBrowsing(false)}
					/>
				)}
				<label>
					<span>Model</span>
					<input value={model} onChange={e => setModel(e.target.value)} placeholder={MODEL_HINT[service]} spellCheck={false} />
				</label>
				<label>
					<span>Autonomy</span>
					<div className="segmented">
						<button type="button" className={autonomy === "safe" ? "on" : ""} onClick={() => setAutonomy("safe")}>
							Safe · edits only
						</button>
						<button type="button" className={autonomy === "full" ? "on danger" : ""} onClick={() => setAutonomy("full")}>
							Full · no approvals
						</button>
					</div>
					<small className="muted">
						{autonomy === "safe"
							? "File edits only. Shell commands, scripts and sub-agents need approval, which background runs can't give, so they are refused."
							: "Runs shell commands, scripts and sub-agents without asking (yolo / bypassPermissions). Use on trusted repos or sandboxes."}
					</small>
				</label>
				<label>
					<span>Color</span>
					<div className="swatches">
						{AGENT_COLORS.map(c => (
							<button type="button" key={c} className={`swatch ${(color || agent?.color) === c ? "on" : ""}`} style={{ background: c }} onClick={() => setColor(c)} aria-label={c} />
						))}
					</div>
				</label>
				{error && <div className="error-box">{error}</div>}
				<footer className="form-foot">
					{agent && (
						<button type="button" className="danger ghost" onClick={remove}>
							Delete agent
						</button>
					)}
					<span className="spacer" />
					<button type="button" className="ghost" onClick={onClose}>
						Cancel
					</button>
					<button type="submit" className="primary" disabled={busy}>
						{agent ? "Save" : "Create agent"}
					</button>
				</footer>
			</form>
		</Modal>
	);
}

export function TaskForm({
	state,
	agentId,
	projectId,
	onClose,
	onCreated,
}: {
	state: State;
	agentId?: string;
	projectId?: string;
	onClose: () => void;
	onCreated: (id: string) => void;
}) {
	const [agent, setAgent] = useState(agentId ?? state.agents[0]?.id ?? "");
	const [project, setProject] = useState(projectId ?? "");
	const [title, setTitle] = useState("");
	const [prompt, setPrompt] = useState("");
	const { error, busy, run } = useSubmit(onClose);
	const submit = (e?: FormEvent) => {
		e?.preventDefault();
		void run(async () => {
			const task = await api<{ id: string }>("/api/tasks", "POST", { agentId: agent, title, prompt, projectId: project });
			onCreated(task.id);
		});
	};
	const selected = state.agents.find(a => a.id === agent);
	const role = state.roles.find(r => r.id === selected?.roleId);
	const pending = (agentId: string) => state.tasks.filter(t => t.agentId === agentId && (t.status === "running" || t.status === "queued")).length;
	const busyCount = pending(agent);
	const hostLabel = (hostId: string) => (hostId === LOCAL_HOST_ID ? "this Mac" : (state.hosts.find(h => h.id === hostId)?.name ?? "?"));
	const serviceLabel = (id: ServiceId) => SERVICES.find(s => s.id === id)?.label ?? id;

	return (
		<Modal title={selected ? `New task · ${selected.name}${role ? ` (${role.name})` : ""}` : "New task"} onClose={onClose} wide>
			{state.agents.length === 0 ? (
				<p className="muted">Create an agent first.</p>
			) : (
				<form onSubmit={submit} className="form">
					{/* Not a <label>: a click on the gaps would activate the first agent button. */}
					<div className="field">
						<span>Agent</span>
						<div className="agent-options">
							{state.agents.map(a => {
								const r = state.roles.find(r => r.id === a.roleId);
								const n = pending(a.id);
								return (
									<button type="button" key={a.id} className={`agent-option ${a.id === agent ? "on" : ""}`} style={{ "--chip": a.color } as React.CSSProperties} onClick={() => setAgent(a.id)}>
										<span className="agent-option-head">
											<span className="agent-option-name" style={{ color: a.color }}>
												{a.name}
											</span>
											{n > 0 && <span className="dim small">{n} busy</span>}
										</span>
										<RolePill role={r} />
										<span className="dim small">
											{serviceLabel(a.service)} · {hostLabel(a.hostId)}
										</span>
									</button>
								);
							})}
						</div>
					</div>
					{selected && (
						<div className="agent-brief" style={{ "--chip": role?.color ?? selected.color } as React.CSSProperties}>
							<div>
								<span style={{ color: selected.color }}>{selected.name}</span>
								<span className="dim"> works as </span>
								<span style={{ color: role?.color }}>
									{role?.glyph} {role?.name ?? selected.roleId}
								</span>
								{role?.delegates && <span className="dim"> · can delegate</span>}
							</div>
							{role?.description && <div className="muted small">{role.description}</div>}
							<div className="dim small">
								{serviceLabel(selected.service)} · {hostLabel(selected.hostId)} · <span className="path">{workspaceOf(selected)}</span>
								{selected.model && ` · ${selected.model}`}
								{selected.autonomy === "full" && " · full auto"}
								{busyCount > 0 && ` · ${busyCount} ahead in queue`}
							</div>
						</div>
					)}
					<label>
						<span>Title</span>
						<input value={title} onChange={e => setTitle(e.target.value)} placeholder="Defaults to the first line of the prompt" />
					</label>
					{state.projects.length > 0 && (
						<label>
							<span>Folder</span>
							<select value={project} onChange={e => setProject(e.target.value)}>
								<option value="">Unfiled</option>
								{[...state.projects]
									.sort((a, b) => a.name.localeCompare(b.name))
									.map(p => (
										<option key={p.id} value={p.id}>
											▸ {p.name}
										</option>
									))}
							</select>
						</label>
					)}
					<label>
						<span>Prompt</span>
						<textarea
							value={prompt}
							onChange={e => setPrompt(e.target.value)}
							rows={9}
							autoFocus
							placeholder={role?.delegates ? "Describe the goal. The manager will plan it and propose subtasks for the team." : "What should this agent do?"}
							onKeyDown={e => {
								if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit();
							}}
						/>
					</label>
					{error && <div className="error-box">{error}</div>}
					<footer className="form-foot">
						<small className="muted">Runs in the background on the agent's host · ⌘↵ to queue</small>
						<span className="spacer" />
						<button type="button" className="ghost" onClick={onClose}>
							Cancel
						</button>
						<button type="submit" className="primary" disabled={busy || !prompt.trim()}>
							Queue task
						</button>
					</footer>
				</form>
			)}
		</Modal>
	);
}

export function RoleForm({ role, onClose }: { role?: Role; onClose: () => void }) {
	const [name, setName] = useState(role?.name ?? "");
	const [glyph, setGlyph] = useState(role?.glyph ?? "●");
	const [color, setColor] = useState(role?.color ?? AGENT_COLORS[0]!);
	const [description, setDescription] = useState(role?.description ?? "");
	const [delegates, setDelegates] = useState(role?.delegates ?? false);
	const { error, busy, run } = useSubmit(onClose);
	const submit = (e: FormEvent) => {
		e.preventDefault();
		const body = { name, glyph, color, description, delegates };
		void run(() => (role ? api(`/api/roles/${role.id}`, "PATCH", body) : api("/api/roles", "POST", body)));
	};
	return (
		<Modal title={role ? `Edit role · ${role.name}` : "New role"} onClose={onClose}>
			<form onSubmit={submit} className="form">
				<div className="grid-role">
					<label>
						<span>Glyph</span>
						<input value={glyph} onChange={e => setGlyph(e.target.value)} maxLength={2} className="center" />
					</label>
					<label>
						<span>Name</span>
						<input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. QA engineer" autoFocus />
					</label>
				</div>
				<label>
					<span>Description · becomes the agent's role brief</span>
					<textarea value={description} onChange={e => setDescription(e.target.value)} rows={5} placeholder="What this role is responsible for, how it works, what it must not do." />
				</label>
				<label>
					<span>Color</span>
					<div className="swatches">
						{AGENT_COLORS.map(c => (
							<button type="button" key={c} className={`swatch ${color === c ? "on" : ""}`} style={{ background: c }} onClick={() => setColor(c)} aria-label={c} />
						))}
					</div>
				</label>
				<label className="check">
					<input type="checkbox" checked={delegates} onChange={e => setDelegates(e.target.checked)} />
					<span>Can delegate — sees the team roster and may propose subtasks (```dispatch blocks)</span>
				</label>
				{error && <div className="error-box">{error}</div>}
				<footer className="form-foot">
					<span className="spacer" />
					<button type="button" className="ghost" onClick={onClose}>
						Cancel
					</button>
					<button type="submit" className="primary" disabled={busy}>
						{role ? "Save" : "Add role"}
					</button>
				</footer>
			</form>
		</Modal>
	);
}

interface Candidate {
	name: string;
	target: string;
	port?: number;
	identityFile?: string;
	source: string;
}

export function HostForm({ host, onClose }: { host?: Host; onClose: () => void }) {
	const [name, setName] = useState(host?.name ?? "");
	const [target, setTarget] = useState(host?.target ?? "");
	const [port, setPort] = useState(host?.port ? String(host.port) : "");
	const [identityFile, setIdentityFile] = useState(host?.identityFile ?? "");
	const [candidates, setCandidates] = useState<Candidate[]>([]);
	const { error, busy, run } = useSubmit(onClose);
	useEffect(() => {
		if (!host) void api<Candidate[]>("/api/hosts/discover").then(setCandidates);
	}, [host]);
	const submit = (e: FormEvent) => {
		e.preventDefault();
		const body = { name, target, port, identityFile };
		void run(() => (host ? api(`/api/hosts/${host.id}`, "PATCH", body) : api("/api/hosts", "POST", body)));
	};
	return (
		<Modal title={host ? `Edit host · ${host.name}` : "Add SSH host"} onClose={onClose}>
			<form onSubmit={submit} className="form">
				{candidates.length > 0 && (
					<label>
						<span>Import from ~/.ssh/config and omp</span>
						<div className="chips">
							{candidates.map(c => (
								<button
									type="button"
									key={`${c.source}:${c.name}`}
									className={`chip ${c.target === target ? "on" : ""}`}
									onClick={() => {
										setName(c.name);
										setTarget(c.target);
										setPort(c.port ? String(c.port) : "");
										setIdentityFile(c.identityFile ?? "");
									}}
								>
									{c.name} <span className="dim">{c.source}</span>
								</button>
							))}
						</div>
					</label>
				)}
				<div className="grid2">
					<label>
						<span>Name</span>
						<input value={name} onChange={e => setName(e.target.value)} placeholder="gpu-box" />
					</label>
					<label>
						<span>SSH target</span>
						<input value={target} onChange={e => setTarget(e.target.value)} placeholder="alias or user@host" spellCheck={false} autoFocus={!host} />
					</label>
				</div>
				<div className="grid2">
					<label>
						<span>Port</span>
						<input value={port} onChange={e => setPort(e.target.value.replace(/\D/g, ""))} placeholder="22" />
					</label>
					<label>
						<span>Identity file</span>
						<input value={identityFile} onChange={e => setIdentityFile(e.target.value)} placeholder="~/.ssh/id_ed25519 (optional)" spellCheck={false} />
					</label>
				</div>
				<small className="muted">Key-based auth only (BatchMode). The host needs claude, codex or omp installed and logged in; the dashboard probes it on save.</small>
				{error && <div className="error-box">{error}</div>}
				<footer className="form-foot">
					<span className="spacer" />
					<button type="button" className="ghost" onClick={onClose}>
						Cancel
					</button>
					<button type="submit" className="primary" disabled={busy || !target.trim()}>
						{busy ? "Connecting…" : host ? "Save" : "Add & test"}
					</button>
				</footer>
			</form>
		</Modal>
	);
}
