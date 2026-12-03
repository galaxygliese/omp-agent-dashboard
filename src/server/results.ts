import { mkdirSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { type Agent, isFollowUp, type ResultPage, type Task, workspaceOf } from "../shared/types";
import { DATA_DIR } from "./env";
import { hostFor, readHostFile } from "./ssh";
import { newId, type Store } from "./store";

const RESULTS_DIR = join(DATA_DIR, "results");
const MARKDOWN = /\.(md|markdown|mdx)$/i;
const MAX_FILE_BYTES = 2 * 1024 * 1024;

export const resultFile = (id: string): string => join(RESULTS_DIR, `${id}.md`);

/** Cap on a page handed to another agent: omp takes its prompt as one argument, which Linux limits to 128 KiB. */
const MAX_HANDOFF_BYTES = 96 * 1024;

/** Preamble giving an agent a result page it did not write (empty if the page was deleted meanwhile). */
export async function handoffContext(store: Store, pageId: string): Promise<string> {
	const page = store.state.results.find(r => r.id === pageId);
	if (!page) return "";
	const bytes = Buffer.from((await Bun.file(resultFile(page.id)).text()).trim());
	const text =
		bytes.length > MAX_HANDOFF_BYTES
			? `${bytes.subarray(0, MAX_HANDOFF_BYTES).toString().replace(/\uFFFD$/, "")}\n\n[… cut here: the document continues for ${bytes.length - MAX_HANDOFF_BYTES} more bytes]`
			: bytes.toString();
	return [
		`The user is reading "${page.title}", a document written by ${page.agentName}. Its text is below; their message about it follows.`,
		`<document title="${page.title.replace(/"/g, "'")}">\n${text}\n</document>`,
	].join("\n\n");
}

/** File name offered when downloading a page. */
export function downloadName(page: ResultPage): string {
	if (page.kind === "file") return MARKDOWN.test(page.title) ? page.title : `${page.title}.md`;
	const slug = page.title
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 60);
	return `${slug || "result"}.md`;
}

type PageSource = Omit<ResultPage, "id" | "bytes" | "kind" | "title" | "path">;

function sourceOf(task: Task, agent: Agent | undefined): PageSource {
	return {
		taskId: task.id,
		agentId: task.agentId,
		agentName: agent?.name ?? "deleted agent",
		agentColor: agent?.color ?? "#8a93a3",
		roleId: agent?.roleId ?? "",
		hostId: agent?.hostId ?? "local",
		createdAt: task.endedAt ?? Date.now(),
		...(task.projectId ? { projectId: task.projectId } : {}),
	};
}

async function savePage(store: Store, source: PageSource, meta: Pick<ResultPage, "kind" | "title" | "path">, text: string): Promise<void> {
	mkdirSync(RESULTS_DIR, { recursive: true });
	const id = newId();
	await Bun.write(resultFile(id), text);
	store.state.results.push({ ...source, ...meta, id, bytes: Buffer.byteLength(text) });
	store.changed();
}

/**
 * The page whose chat a task belongs to: the page it was sent from, or the nearest page up its follow-up chain.
 * Its reply stays in that chat instead of becoming a page of its own.
 */
function chatPageOf(store: Store, task: Task): ResultPage | undefined {
	const { results, tasks } = store.state;
	for (let t: Task | undefined = task; t; t = isFollowUp(t) ? tasks.find(p => p.id === t?.parentTaskId) : undefined) {
		const turn = t;
		const page = results.find(r => r.id === turn.resultId || (turn !== task && r.taskId === turn.id));
		if (page) return page;
	}
	return undefined;
}

/**
 * Copies a finished task's answer and the Markdown files it wrote into the dashboard's result pages. A turn of a
 * page's chat adds no answer page (the reply is in the chat), and a file it revises updates that file's page.
 * Returns one message per file that could not be read (moved or deleted, host unreachable).
 */
export async function collectResults(store: Store, task: Task, agent: Agent): Promise<string[]> {
	const source = sourceOf(task, agent);
	const inChat = chatPageOf(store, task) !== undefined;
	const answer = task.result?.trim();
	if (answer && !inChat) await savePage(store, source, { kind: "answer", title: task.title }, answer);

	const failures: string[] = [];
	const files = new Set((task.files ?? []).filter(f => MARKDOWN.test(f)));
	if (!files.size) return failures;
	const host = hostFor(store.state.hosts, agent.hostId);
	for (const path of files) {
		try {
			const text = await readHostFile(host, workspaceOf(agent), path, MAX_FILE_BYTES);
			const page = inChat ? store.state.results.find(r => r.kind === "file" && r.path === path && r.agentId === agent.id && r.hostId === source.hostId) : undefined;
			if (!page) {
				await savePage(store, source, { kind: "file", title: basename(path), path }, text);
				continue;
			}
			await Bun.write(resultFile(page.id), text);
			page.bytes = Buffer.byteLength(text);
			page.updatedAt = Date.now();
			store.changed();
		} catch (err) {
			failures.push(`${path}: ${err instanceof Error ? err.message : String(err)}`);
		}
	}
	return failures;
}

/** One-time import of answers from tasks that finished before result pages existed (chat turns excepted, as above). */
export async function backfillAnswers(store: Store): Promise<void> {
	for (const task of store.state.tasks) {
		const answer = task.status === "done" ? task.result?.trim() : undefined;
		if (!answer || chatPageOf(store, task)) continue;
		const agent = store.state.agents.find(a => a.id === task.agentId);
		await savePage(store, sourceOf(task, agent), { kind: "answer", title: task.title }, answer);
	}
}

export function deleteResult(store: Store, id: string): boolean {
	const before = store.state.results.length;
	store.state.results = store.state.results.filter(r => r.id !== id);
	if (store.state.results.length === before) return false;
	rmSync(resultFile(id), { force: true });
	store.changed();
	return true;
}
