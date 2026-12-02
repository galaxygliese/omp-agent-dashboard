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
	cwd: string;
	model?: string;
	autonomy: Autonomy;
	color: string;
	createdAt: number;
}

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

export interface State {
	roles: Role[];
	hosts: Host[];
	agents: Agent[];
	tasks: Task[];
	external: ExternalSession[];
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
