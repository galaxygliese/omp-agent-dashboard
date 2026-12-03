import { mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { ACTIVITY_PREVIEW, type Activity, NOTIFY_EVENTS, type Role, type Settings, type State, type Task } from "../shared/types";
import { DATA_DIR } from "./env";

const STATE_FILE = join(DATA_DIR, "state.json");
const MAX_TASKS = 500;
const MAX_ACTIVITY = 400;
const MAX_EXTERNAL = 60;

export const DEFAULT_ROLES: Role[] = [
	{
		id: "manager",
		name: "Manager",
		glyph: "◆",
		color: "#bb9af7",
		delegates: true,
		builtin: true,
		description:
			"Engineering/product manager. Clarifies the goal, breaks it into small self-contained subtasks, assigns each to the best-suited teammate, and reviews outcomes. Does not implement work a teammate can do.",
	},
	{
		id: "dev",
		name: "Developer",
		glyph: "λ",
		color: "#7aa2f7",
		delegates: false,
		builtin: true,
		description:
			"Senior software engineer. Implements features and fixes with minimal, idiomatic changes, follows the repository's conventions, and verifies work with the project's checks and tests.",
	},
	{
		id: "reviewer",
		name: "Reviewer",
		glyph: "◎",
		color: "#9ece6a",
		delegates: false,
		builtin: true,
		description:
			"Code reviewer. Reads diffs and code to find bugs, security issues, and risky changes. Reports findings with file/line evidence and severity. Does not edit files.",
	},
	{
		id: "marketer",
		name: "Marketer",
		glyph: "✦",
		color: "#e0af68",
		delegates: false,
		builtin: true,
		description:
			"Product marketer. Writes positioning, launch posts, release notes, landing-page and social copy that is concrete, benefit-led, and free of hype.",
	},
	{
		id: "designer",
		name: "Designer",
		glyph: "◐",
		color: "#ff9e64",
		delegates: false,
		builtin: true,
		description:
			"UI/UX designer. Proposes layouts, interaction flows, and visual polish; implements styling changes with accessible contrast and consistent spacing.",
	},
	{
		id: "researcher",
		name: "Researcher",
		glyph: "◈",
		color: "#7dcfff",
		delegates: false,
		builtin: true,
		description:
			"Researcher. Investigates codebases, docs, and the web; returns concise findings with sources and clear recommendations.",
	},
];

type Listener = () => void;

export class Store {
	state: State;
	private saveTimer: Timer | undefined;
	private emitTimer: Timer | undefined;
	private listeners = new Set<Listener>();
	/** Saved state predates result pages: finished answers should be imported once. */
	needsResultBackfill = false;

	private constructor(state: State) {
		this.state = state;
	}

	static async load(): Promise<Store> {
		mkdirSync(DATA_DIR, { recursive: true });
		const file = Bun.file(STATE_FILE);
		const saved: Partial<State> = (await file.exists()) ? await file.json() : {};
		const settings: Settings = {
			slack: { webhookUrl: "", events: NOTIFY_EVENTS.map(e => e.id), ...saved.settings?.slack },
		};
		const store = new Store({
			roles: saved.roles?.length ? saved.roles : DEFAULT_ROLES,
			hosts: saved.hosts ?? [],
			agents: saved.agents ?? [],
			tasks: saved.tasks ?? [],
			external: saved.external ?? [],
			settings,
			results: saved.results ?? [],
			projects: saved.projects ?? [],
		});
		store.needsResultBackfill = saved.tasks !== undefined && saved.results === undefined;
		return store;
	}

	onChange(listener: Listener): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	/** Mark state dirty: persists (debounced) and notifies listeners (throttled). */
	changed(): void {
		this.saveTimer ??= setTimeout(() => {
			this.saveTimer = undefined;
			this.flush();
		}, 500);
		this.emitTimer ??= setTimeout(() => {
			this.emitTimer = undefined;
			for (const l of this.listeners) l();
		}, 120);
	}

	flush(): void {
		this.prune();
		const tmp = `${STATE_FILE}.tmp`;
		Bun.write(tmp, JSON.stringify(this.state)).then(() => renameSync(tmp, STATE_FILE));
	}

	/** Broadcast shape: activity trimmed to keep frames small. */
	snapshot(): State {
		return {
			...this.state,
			tasks: this.state.tasks.map(t => ({ ...t, activity: t.activity.slice(-ACTIVITY_PREVIEW) })),
			external: this.state.external.map(e => ({ ...e, activity: e.activity.slice(-ACTIVITY_PREVIEW) })),
		};
	}

	task(id: string): Task | undefined {
		return this.state.tasks.find(t => t.id === id);
	}

	pushActivity(target: { activity: Activity[]; activityCount?: number }, entry: Activity): void {
		target.activity.push(entry);
		if (target.activity.length > MAX_ACTIVITY) target.activity.splice(0, target.activity.length - MAX_ACTIVITY);
		if (target.activityCount !== undefined) target.activityCount++;
		this.changed();
	}

	private prune(): void {
		const { tasks, external } = this.state;
		if (tasks.length > MAX_TASKS) {
			const finished = tasks
				.filter(t => t.status !== "running" && t.status !== "queued")
				.sort((a, b) => (a.endedAt ?? a.createdAt) - (b.endedAt ?? b.createdAt));
			const drop = new Set(finished.slice(0, tasks.length - MAX_TASKS).map(t => t.id));
			this.state.tasks = tasks.filter(t => !drop.has(t.id));
		}
		if (external.length > MAX_EXTERNAL) {
			external.sort((a, b) => b.updatedAt - a.updatedAt);
			external.length = MAX_EXTERNAL;
		}
	}
}

export const newId = (): string => Bun.randomUUIDv7().replaceAll("-", "").slice(-12);
