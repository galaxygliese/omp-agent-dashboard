import { useCallback, useEffect, useState } from "react";
import type { Agent } from "../shared/types";
import { useLiveState } from "./api";
import { TaskDetail } from "./detail";
import { AgentForm, TaskForm } from "./forms";
import { type FolderFilter, ResultsView } from "./results";
import { SettingsView } from "./settings";
import { Spinner } from "./ui";
import { AgentsView, BoardView, HostsView, LiveView, RolesView } from "./views";

type Tab = "agents" | "board" | "results" | "roles" | "hosts" | "live" | "settings";
const TABS: { id: Tab; label: string; key: string }[] = [
	{ id: "agents", label: "Agents", key: "1" },
	{ id: "board", label: "Tasks", key: "2" },
	{ id: "results", label: "Results", key: "3" },
	{ id: "roles", label: "Roles", key: "4" },
	{ id: "hosts", label: "Hosts", key: "5" },
	{ id: "live", label: "Live", key: "6" },
	{ id: "settings", label: "Settings", key: "7" },
];

/** The macOS shell loads `/?app=1`: leave room for the traffic lights in the draggable title strip. */
const IN_APP = new URLSearchParams(location.search).has("app");

export function App() {
	const { state, info, connected } = useLiveState();
	const [tab, setTab] = useState<Tab>(() => (localStorage.getItem("tab") as Tab) || "agents");
	const [taskId, setTaskId] = useState<string | undefined>();
	const [resultId, setResultId] = useState<string | undefined>();
	const [folder, setFolder] = useState<FolderFilter>(() => localStorage.getItem("folder") || "all");
	const [agentForm, setAgentForm] = useState<Agent | "new" | undefined>();
	const [taskForm, setTaskForm] = useState<{ agentId?: string } | undefined>();

	useEffect(() => localStorage.setItem("tab", tab), [tab]);
	useEffect(() => localStorage.setItem("folder", folder), [folder]);
	const openTask = useCallback((id: string) => setTaskId(id), []);
	const openResult = useCallback((id: string) => {
		setResultId(id);
		setTab("results");
	}, []);

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			const typing = e.target instanceof HTMLElement && e.target.closest("input, textarea, select");
			if (typing || agentForm || taskForm) return;
			const t = TABS.find(t => t.key === e.key && e.metaKey);
			if (t) {
				e.preventDefault();
				setTab(t.id);
			} else if (e.key === "n" && e.metaKey) {
				e.preventDefault();
				setTaskForm({});
			} else if (e.key === "Escape") setTaskId(undefined);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [agentForm, taskForm]);

	if (!state) {
		return (
			<div className={`boot ${IN_APP ? "in-app" : ""}`}>
				<Spinner color="var(--accent)" /> connecting to omp-dash…
			</div>
		);
	}

	const running = state.tasks.filter(t => t.status === "running").length;
	const queued = state.tasks.filter(t => t.status === "queued").length;
	const live = state.external.filter(e => e.status === "running" || e.status === "waiting").length;
	// An open task panel follows the selected result, so a follow-up goes to the agent that wrote it.
	const selectResult = (id: string) => {
		setResultId(id);
		if (taskId) setTaskId(state.results.find(r => r.id === id)?.taskId ?? taskId);
	};

	return (
		<div className={`app ${IN_APP ? "in-app" : ""} ${taskId ? "with-detail" : ""}`}>
			<header className="topbar">
				<div className="brand">
					<span className="logo">
						S<span className="logo-cursor">_</span>
					</span>{" "}
					omp<span className="dim">/</span>s-agent
				</div>
				<nav className="tabs">
					{TABS.map(t => (
						<button key={t.id} className={`tab ${tab === t.id ? "on" : ""}`} onClick={() => setTab(t.id)} title={`⌘${t.key}`}>
							{t.label}
							{t.id === "live" && live > 0 && <span className="count">{live}</span>}
							{t.id === "board" && running + queued > 0 && <span className="count">{running + queued}</span>}
						</button>
					))}
				</nav>
				<div className="status-line">
					{running > 0 ? (
						<span>
							<Spinner color="var(--accent)" /> {running} running
						</span>
					) : (
						<span className="dim">idle</span>
					)}
					{queued > 0 && <span className="dim">· {queued} queued</span>}
					<span className={`conn ${connected ? "on" : "off"}`} title={connected ? "connected" : "reconnecting…"}>
						●
					</span>
				</div>
				<div className="top-actions">
					<button className="ghost" onClick={() => setAgentForm("new")}>
						+ Agent
					</button>
					<button className="primary" onClick={() => setTaskForm({})} title="⌘N">
						+ Task
					</button>
				</div>
			</header>

			<main className="main">
				<div className="content">
					{tab === "agents" && (
						<AgentsView
							state={state}
							onOpenTask={openTask}
							onNewTask={agentId => setTaskForm({ agentId })}
							onEditAgent={a => setAgentForm(a)}
							onNewAgent={() => setAgentForm("new")}
						/>
					)}
					{tab === "board" && <BoardView state={state} onOpenTask={openTask} selected={taskId} />}
					{tab === "results" && (
						<ResultsView state={state} selected={resultId} onSelect={selectResult} onOpenTask={openTask} folder={folder} onFolder={setFolder} />
					)}
					{tab === "roles" && <RolesView state={state} />}
					{tab === "hosts" && <HostsView state={state} info={info} />}
					{tab === "live" && <LiveView state={state} />}
					{tab === "settings" && <SettingsView state={state} />}
				</div>
				{taskId && state.tasks.some(t => t.id === taskId) && <TaskDetail state={state} taskId={taskId} onSelect={openTask} onOpenResult={openResult} onClose={() => setTaskId(undefined)} />}
			</main>

			<footer className="statusbar">
				<span>omp-dash {info?.version}</span>
				<span className="sep">│</span>
				<span>{state.agents.length} agents</span>
				<span className="sep">│</span>
				<span>{state.hosts.length} ssh hosts</span>
				<span className="sep">│</span>
				<span>local: {info?.localServices.join(", ") || "no CLIs found"}</span>
				<span className="spacer" />
				<span className="dim">⌘1-7 views · ⌘N task · esc close</span>
			</footer>

			{agentForm && <AgentForm state={state} info={info} agent={agentForm === "new" ? undefined : agentForm} onClose={() => setAgentForm(undefined)} />}
			{taskForm && (
				<TaskForm
					state={state}
					agentId={taskForm.agentId}
					// New tasks default to the folder being browsed in Results.
					projectId={state.projects.some(p => p.id === folder) ? folder : undefined}
					onClose={() => setTaskForm(undefined)}
					onCreated={openTask}
				/>
			)}
		</div>
	);
}
