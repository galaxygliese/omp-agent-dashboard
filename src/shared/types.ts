export type ServiceId = "claude" | "codex" | "omp";
export const SERVICES: { id: ServiceId; label: string; bin: string; supportsResume: boolean }[] = [
	{ id: "claude", label: "Claude Code", bin: "claude", supportsResume: true },
	{ id: "codex", label: "Codex", bin: "codex", supportsResume: false },
	{ id: "omp", label: "omp", bin: "omp", supportsResume: true },
];

/** "safe": edits allowed, shell/dangerous actions refused. "full": no approvals (yolo). */
export type Autonomy = "safe" | "full";

export interface Role {
	id: string;
	name: string;
	description: string;
	color: string;
	glyph: string;
	/** Manager-style role: may emit ```dispatch blocks that create subtasks for other agents. */
	delegates: boolean;
	builtin?: boolean;
}

export interface Host {
	id: string;
	name: string;
	/** ssh destination: an ~/.ssh/config alias or user@hostname */
	target: string;
	port?: number;
	identityFile?: string;
	services?: ServiceId[];
	check?: { ok: boolean; at: number; message: string };
}

export const LOCAL_HOST_ID = "local";

export interface Agent {
	id: string;
	name: string;
	roleId: string;
	service: ServiceId;
	hostId: string;
	/** Workspace directory on the host (`~/…` or absolute); empty means the agent's own default workspace. */
	cwd: string;
	model?: string;
	autonomy: Autonomy;
	color: string;
	createdAt: number;
}

/** Directory an agent runs in: its chosen workspace, or its own folder created on first run. */
export const workspaceOf = (agent: Pick<Agent, "id" | "cwd">): string => agent.cwd || `~/.omp-dash/workspaces/${agent.id}`;

export type TaskStatus = "queued" | "running" | "done" | "failed" | "cancelled";
export type StepStatus = "pending" | "in_progress" | "completed";

export interface Step {
	text: string;
	status: StepStatus;
	phase?: string;
}

export type ActivityKind = "tool" | "text" | "error" | "system" | "result";

export interface Activity {
	at: number;
	kind: ActivityKind;
	title: string;
	detail?: string;
}

export interface DispatchItem {
	agent: string;
	title: string;
	prompt: string;
}

export interface RunHandle {
	hostId: string;
	dir: string;
	pid?: number;
	offset: number;
}

export interface Task {
	id: string;
	agentId: string;
	title: string;
	prompt: string;
	status: TaskStatus;
	createdAt: number;
	startedAt?: number;
	endedAt?: number;
	steps: Step[];
	activity: Activity[];
	activityCount: number;
	result?: string;
	error?: string;
	costUsd?: number;
	tokens?: number;
	sessionId?: string;
	/** Resume this service session (follow-up). */
	resumeSessionId?: string;
	parentTaskId?: string;
	dispatch?: DispatchItem[];
	dispatched?: boolean;
	run?: RunHandle;
	exitCode?: number;
	/** Files the agent created or edited, as its CLI reported them (absolute or workspace-relative). */
	files?: string[];
	/** Folder its results are filed into; follow-ups, retries and subtasks inherit it. */
	projectId?: string;
	/** Result page this message was sent from: it belongs to that page's chat. */
	resultId?: string;
	/** Sent with Background on: the chat does not wait for its reply. */
	background?: boolean;
}

/**
 * A readable document produced by a finished task: its final answer, or a Markdown file it wrote,
 * copied into the dashboard so it stays readable (and downloadable) after the host or task is gone.
 */
export interface ResultPage {
	id: string;
	taskId: string;
	kind: "answer" | "file";
	/** Task title for an answer; file name for a file. */
	title: string;
	/** Source path on the agent's host (files only). */
	path?: string;
	/** Who produced it, as of then: the agent may be renamed or deleted later. */
	agentId: string;
	agentName: string;
	agentColor: string;
	roleId: string;
	hostId: string;
	createdAt: number;
	bytes: number;
	/** When a chat turn last rewrote the file (the page keeps its place in the chat). */
	updatedAt?: number;
	/** Folder it is filed in; unset means unfiled. */
	projectId?: string;
}

/** A follow-up resumes its parent's session; chains of them form one conversation. */
export const isFollowUp = (t: Task): boolean => Boolean(t.resumeSessionId && t.parentTaskId);

/**
 * The chat under a result page, oldest first: the task that wrote the page, every message sent from the page,
 * and every follow-up of those (including ones sent from a task's own panel).
 */
export function resultChat(tasks: Task[], page: ResultPage): Task[] {
	const chat = tasks.filter(t => t.id === page.taskId || t.resultId === page.id);
	for (let i = 0; i < chat.length; i++) {
		for (const t of tasks) if (t.parentTaskId === chat[i]!.id && isFollowUp(t) && !chat.includes(t)) chat.push(t);
	}
	return chat.sort((a, b) => a.createdAt - b.createdAt);
}

/** A named folder grouping tasks and the result pages they produce. */
export interface Project {
	id: string;
	name: string;
	createdAt: number;
}

export type ExternalStatus = "running" | "idle" | "waiting" | "ended";

/** A Claude Code / omp session reported by the plugin hooks (not launched by the dashboard). */
export interface ExternalSession {
	id: string;
	service: ServiceId;
	sessionId: string;
	cwd: string;
	title: string;
	status: ExternalStatus;
	steps: Step[];
	activity: Activity[];
	startedAt: number;
	updatedAt: number;
}

/** Events that can be posted to a Slack incoming webhook. */
export type NotifyEvent = "done" | "failed" | "waiting";
export const NOTIFY_EVENTS: { id: NotifyEvent; label: string }[] = [
	{ id: "done", label: "Task finished" },
	{ id: "failed", label: "Task failed" },
	{ id: "waiting", label: "Live session needs input" },
];

export interface SlackSettings {
	/** Incoming-webhook URL; empty disables Slack. */
	webhookUrl: string;
	events: NotifyEvent[];
	/** Outcome of the latest delivery. */
	last?: { ok: boolean; at: number; message: string };
}

export interface Settings {
	slack: SlackSettings;
}

export interface State {
	roles: Role[];
	hosts: Host[];
	agents: Agent[];
	tasks: Task[];
	external: ExternalSession[];
	settings: Settings;
	results: ResultPage[];
	projects: Project[];
}

export interface ServerInfo {
	version: string;
	port: number;
	localServices: ServiceId[];
	home: string;
}

export type ServerMessage =
	| { type: "state"; state: State }
	| { type: "info"; info: ServerInfo };

/** Activity entries shipped in broadcasts; full history is fetched per task. */
export const ACTIVITY_PREVIEW = 40;
