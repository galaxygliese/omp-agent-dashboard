import { useEffect, useMemo, useRef, useState } from "react";
import { LOCAL_HOST_ID, type Project, type ResultPage, type State } from "../shared/types";
import { api } from "./api";
import { ResultChat } from "./chat";
import { Markdown } from "./markdown";
import { ago, RolePill, Spinner } from "./ui";

const fmtBytes = (n: number): string => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** Results sidebar filter: every page, pages without a folder, or one folder's id. */
export type FolderFilter = "all" | "unfiled" | (string & {});

const inFolder = (p: ResultPage, folder: FolderFilter): boolean => (folder === "all" ? true : folder === "unfiled" ? !p.projectId : p.projectId === folder);

/** Inline name field for creating or renaming a folder: Enter or blur commits, Escape cancels. */
function FolderNameInput({ initial = "", onCommit, onClose }: { initial?: string; onCommit: (name: string) => void; onClose: () => void }) {
	const [name, setName] = useState(initial);
	// Enter commits and unmounts; a trailing blur must not commit a second time.
	const settled = useRef(false);
	// Finder-style: the current name starts selected, so typing replaces it.
	const input = useRef<HTMLInputElement>(null);
	useEffect(() => {
		input.current?.focus();
		input.current?.select();
	}, []);
	const settle = (commit: boolean) => {
		if (settled.current) return;
		settled.current = true;
		const next = name.trim();
		if (commit && next && next !== initial) onCommit(next);
		onClose();
	};
	return (
		<input
			ref={input}
			className="folder-input"
			value={name}
			placeholder="Folder name"
			maxLength={60}
			spellCheck={false}
			onChange={e => setName(e.target.value)}
			onBlur={() => settle(true)}
			onKeyDown={e => {
				if (e.key === "Enter") {
					e.preventDefault();
					settle(true);
				} else if (e.key === "Escape") settle(false);
			}}
		/>
	);
}

function ResultReader({
	page,
	state,
	onOpenTask,
	onOpenResult,
	onMoved,
}: {
	page: ResultPage;
	state: State;
	onOpenTask: (id: string) => void;
	onOpenResult: (id: string) => void;
	onMoved: (projectId: string) => void;
}) {
	const [text, setText] = useState<string>();
	const [error, setError] = useState("");
	const [source, setSource] = useState(false);
	const [copied, setCopied] = useState(false);
	// Mounted per page (keyed by id); loads again when a chat turn rewrites the file.
	useEffect(() => {
		fetch(`/api/results/${page.id}`)
			.then(async res => {
				if (!res.ok) throw new Error(`could not load this page (HTTP ${res.status})`);
				setText(await res.text());
			})
			.catch(err => setError(err instanceof Error ? err.message : String(err)));
	}, [page.id, page.updatedAt]);

	const role = state.roles.find(r => r.id === page.roleId);
	const task = state.tasks.find(t => t.id === page.taskId);
	const host = page.hostId === LOCAL_HOST_ID ? "this Mac" : (state.hosts.find(h => h.id === page.hostId)?.name ?? "removed host");

	const copy = async () => {
		await navigator.clipboard.writeText(text ?? "");
		setCopied(true);
		setTimeout(() => setCopied(false), 1500);
	};
	const remove = () => {
		if (!confirm(`Delete "${page.title}" from Results?\nThe task and any file on the host are kept.`)) return;
		api(`/api/results/${page.id}`, "DELETE").catch(err => setError(err instanceof Error ? err.message : String(err)));
	};
	const move = (projectId: string) => {
		api(`/api/results/${page.id}`, "PATCH", { projectId })
			.then(() => onMoved(projectId))
			.catch(err => setError(err instanceof Error ? err.message : String(err)));
	};

	return (
		<article className="reader">
			<header className="reader-head">
				<div className="reader-heading">
					<h1>{page.title}</h1>
					<div className="reader-meta">
						<span style={{ color: page.agentColor }}>{page.agentName}</span>
						<RolePill role={role} />
						<span className="dim">
							{page.kind === "file" ? "file" : "final answer"} · {host} · {new Date(page.createdAt).toLocaleString()}
							{page.updatedAt ? ` · updated ${ago(page.updatedAt)}` : ""} · {fmtBytes(page.bytes)}
						</span>
					</div>
					{page.path && (
						<div className="reader-path" title={page.path}>
							{page.path}
						</div>
					)}
				</div>
				<div className="reader-actions">
					{state.projects.length > 0 && (
						<select className="folder-select" value={page.projectId ?? ""} onChange={e => move(e.target.value)} title="Move to folder (the task's follow-ups follow)">
							<option value="">Unfiled</option>
							{state.projects.map(p => (
								<option key={p.id} value={p.id}>
									▸ {p.name}
								</option>
							))}
						</select>
					)}
					<div className="segmented">
						<button type="button" className={source ? "" : "on"} onClick={() => setSource(false)}>
							Reader
						</button>
						<button type="button" className={source ? "on" : ""} onClick={() => setSource(true)}>
							Markdown
						</button>
					</div>
					<button className="ghost" onClick={() => void copy()} disabled={text === undefined}>
						{copied ? "✔ Copied" : "Copy"}
					</button>
					<button className="ghost" onClick={() => location.assign(`/api/results/${page.id}?download`)}>
						Download
					</button>
					{task && (
						<button className="ghost" onClick={() => onOpenTask(task.id)}>
							Task
						</button>
					)}
					<button className="ghost danger" onClick={remove}>
						Delete
					</button>
				</div>
			</header>
			<div className="reader-body">
				{error ? <div className="error-box">{error}</div> : text === undefined ? <Spinner /> : source ? <pre className="code">{text}</pre> : <Markdown text={text} />}
				<ResultChat page={page} state={state} onOpenTask={onOpenTask} onOpenResult={onOpenResult} />
			</div>
		</article>
	);
}

export function ResultsView({
	state,
	selected,
	onSelect,
	onOpenTask,
	folder: wanted,
	onFolder,
}: {
	state: State;
	selected?: string;
	onSelect: (id: string) => void;
	onOpenTask: (id: string) => void;
	folder: FolderFilter;
	onFolder: (folder: FolderFilter) => void;
}) {
	const [query, setQuery] = useState("");
	/** "new", or the id of the folder being renamed (ids survive live state updates; objects do not). */
	const [naming, setNaming] = useState<string | undefined>();
	const [error, setError] = useState("");
	const pages = useMemo(() => [...state.results].sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt)), [state.results]);
	const projects = useMemo(() => [...state.projects].sort((a, b) => a.name.localeCompare(b.name)), [state.projects]);
	// A deleted folder falls back to everything.
	const folder: FolderFilter = wanted === "all" || wanted === "unfiled" || projects.some(p => p.id === wanted) ? wanted : "all";
	const project = projects.find(p => p.id === folder);
	const count = (f: FolderFilter) => pages.filter(p => inFolder(p, f)).length;
	const q = query.trim().toLowerCase();
	const taskTitle = (p: ResultPage) => state.tasks.find(t => t.id === p.taskId)?.title ?? "";
	const shown = pages.filter(p => inFolder(p, folder) && (!q || [p.title, p.agentName, p.path ?? "", taskTitle(p)].some(s => s.toLowerCase().includes(q))));
	// A deleted or filtered-out selection falls back to the newest visible page.
	const current = shown.find(p => p.id === selected) ?? shown[0];

	const act = (fn: () => Promise<unknown>) => {
		setError("");
		fn().catch(err => setError(err instanceof Error ? err.message : String(err)));
	};
	const remove = (p: Project) => {
		const n = count(p.id);
		if (!confirm(`Delete folder "${p.name}"?${n ? `\nIts ${n} result${n === 1 ? "" : "s"} stay, moved to Unfiled.` : ""}`)) return;
		act(async () => {
			await api(`/api/projects/${p.id}`, "DELETE");
			onFolder("all");
		});
	};
	const folderRow = (f: FolderFilter, label: React.ReactNode, glyph: string) => (
		<button className={`folder ${folder === f ? "on" : ""}`} onClick={() => onFolder(f)}>
			<span className="folder-glyph">{glyph}</span>
			<span className="folder-name">{label}</span>
			<span className="dim small">{count(f)}</span>
		</button>
	);

	return (
		<div className="results">
			<aside className="results-list">
				<nav className="folders">
					<div className="folders-head">
						<span className="dim small">FOLDERS</span>
						<button className="link" onClick={() => setNaming("new")}>
							+ New
						</button>
					</div>
					{folderRow("all", "All results", "≡")}
					{projects.map(p =>
						naming === p.id ? (
							<FolderNameInput key={p.id} initial={p.name} onCommit={name => act(() => api(`/api/projects/${p.id}`, "PATCH", { name }))} onClose={() => setNaming(undefined)} />
						) : (
							<div key={p.id} className="folder-wrap">
								{folderRow(p.id, p.name, "▸")}
								{folder === p.id && (
									<span className="folder-actions">
										<button className="link" onClick={() => setNaming(p.id)} title="Rename folder">
											Rename
										</button>
										<button className="link danger" onClick={() => remove(p)} title="Delete folder (results are kept)">
											Delete
										</button>
									</span>
								)}
							</div>
						),
					)}
					{naming === "new" && (
						<FolderNameInput onCommit={name => act(async () => onFolder((await api<Project>("/api/projects", "POST", { name })).id))} onClose={() => setNaming(undefined)} />
					)}
					{folderRow("unfiled", "Unfiled", "○")}
					{error && <div className="error-box small">{error}</div>}
				</nav>
				<input
					className="results-search"
					value={query}
					onChange={e => setQuery(e.target.value)}
					placeholder={`Search ${project ? `"${project.name}"` : folder === "unfiled" ? "unfiled" : `${pages.length} results`}…`}
					spellCheck={false}
				/>
				<ul>
					{shown.map(p => {
						const from = p.kind === "file" ? taskTitle(p) : "";
						const where = folder === "all" ? projects.find(f => f.id === p.projectId)?.name : undefined;
						return (
							<li key={p.id}>
								<button className={`result-item ${p.id === current?.id ? "on" : ""}`} onClick={() => onSelect(p.id)}>
									<span className="result-item-title">
										<span className="result-kind" title={p.kind === "file" ? "Markdown file" : "Final answer"}>
											{p.kind === "file" ? "▤" : "◆"}
										</span>
										{p.title}
									</span>
									{from && <span className="dim small result-from">from {from}</span>}
									<span className="small result-item-meta">
										<span style={{ color: p.agentColor }}>{p.agentName}</span>
										<span className="dim">
											{where && <>▸ {where} · </>}
											{ago(p.updatedAt ?? p.createdAt)} · {fmtBytes(p.bytes)}
										</span>
									</span>
								</button>
							</li>
						);
					})}
					{shown.length === 0 && pages.length > 0 && (
						<li className="dim small results-none">{q ? `No results match “${query}”.` : "This folder is empty. Move a result here from the reader, or pick this folder when creating a task."}</li>
					)}
				</ul>
			</aside>
			{current ? (
				<ResultReader
					key={current.id}
					page={current}
					state={state}
					onOpenTask={onOpenTask}
					onOpenResult={onSelect}
					onMoved={id => folder !== "all" && onFolder(id || "unfiled")}
				/>
			) : pages.length === 0 ? (
				<div className="empty">
					<pre className="ascii">{"┌──────┐\n│ ≡≡≡≡ │\n│ ≡≡   │\n└──────┘"}</pre>
					<h3>No results yet</h3>
					<p className="muted">When a task finishes, its final answer and every Markdown file the agent wrote appear here, ready to read, download or delete. Create folders on the left to group them by project.</p>
				</div>
			) : (
				<div />
			)}
		</div>
	);
}
