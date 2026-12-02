import { useEffect, useMemo, useState } from "react";
import { LOCAL_HOST_ID, type ResultPage, type State } from "../shared/types";
import { api } from "./api";
import { Markdown } from "./markdown";
import { ago, RolePill, Spinner } from "./ui";

const fmtBytes = (n: number): string => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

function ResultReader({ page, state, onOpenTask }: { page: ResultPage; state: State; onOpenTask: (id: string) => void }) {
	const [text, setText] = useState<string>();
	const [error, setError] = useState("");
	const [source, setSource] = useState(false);
	const [copied, setCopied] = useState(false);
	// Mounted per page (keyed by id), so this loads once.
	useEffect(() => {
		fetch(`/api/results/${page.id}`)
			.then(async res => {
				if (!res.ok) throw new Error(`could not load this page (HTTP ${res.status})`);
				setText(await res.text());
			})
			.catch(err => setError(err instanceof Error ? err.message : String(err)));
	}, [page.id]);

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

	return (
		<article className="reader">
			<header className="reader-head">
				<div className="reader-heading">
					<h1>{page.title}</h1>
					<div className="reader-meta">
						<span style={{ color: page.agentColor }}>{page.agentName}</span>
						<RolePill role={role} />
						<span className="dim">
							{page.kind === "file" ? "file" : "final answer"} · {host} · {new Date(page.createdAt).toLocaleString()} · {fmtBytes(page.bytes)}
						</span>
					</div>
					{page.path && (
						<div className="reader-path" title={page.path}>
							{page.path}
						</div>
					)}
				</div>
				<div className="reader-actions">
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
			</div>
		</article>
	);
}

export function ResultsView({ state, selected, onSelect, onOpenTask }: { state: State; selected?: string; onSelect: (id: string) => void; onOpenTask: (id: string) => void }) {
	const [query, setQuery] = useState("");
	const pages = useMemo(() => [...state.results].sort((a, b) => b.createdAt - a.createdAt), [state.results]);
	const q = query.trim().toLowerCase();
	const taskTitle = (p: ResultPage) => state.tasks.find(t => t.id === p.taskId)?.title ?? "";
	const shown = q ? pages.filter(p => [p.title, p.agentName, p.path ?? "", taskTitle(p)].some(s => s.toLowerCase().includes(q))) : pages;
	// A deleted or filtered-out selection falls back to the newest visible page.
	const current = shown.find(p => p.id === selected) ?? shown[0];

	if (pages.length === 0) {
		return (
			<div className="empty">
				<pre className="ascii">{"┌──────┐\n│ ≡≡≡≡ │\n│ ≡≡   │\n└──────┘"}</pre>
				<h3>No results yet</h3>
				<p className="muted">When a task finishes, its final answer and every Markdown file the agent wrote appear here, ready to read, download or delete.</p>
			</div>
		);
	}

	return (
		<div className="results">
			<aside className="results-list">
				<input className="results-search" value={query} onChange={e => setQuery(e.target.value)} placeholder={`Search ${pages.length} results…`} spellCheck={false} />
				<ul>
					{shown.map(p => {
						const from = p.kind === "file" ? taskTitle(p) : "";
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
											{ago(p.createdAt)} · {fmtBytes(p.bytes)}
										</span>
									</span>
								</button>
							</li>
						);
					})}
					{shown.length === 0 && <li className="dim small results-none">No results match “{query}”.</li>}
				</ul>
			</aside>
			{current ? <ResultReader key={current.id} page={current} state={state} onOpenTask={onOpenTask} /> : <div />}
		</div>
	);
}
