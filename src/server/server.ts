import type { ServerWebSocket } from "bun";
import pkg from "../../package.json";
import { generateAgentName, pickAgentColor } from "../shared/names";
import {
	type Agent,
	type Autonomy,
	type Host,
	LOCAL_HOST_ID,
	NOTIFY_EVENTS,
	type Project,
	type Role,
	type ServerInfo,
	type ServiceId,
	SERVICES,
	resultChat,
	type Task,
} from "../shared/types";
import index from "../web/index.html";
import { adoptLoginShellPath, HOME } from "./env";
import { ingestHook } from "./hooks";
import { sendTestMessage } from "./notify";
import { backfillAnswers, deleteResult, downloadName, resultFile } from "./results";
import { Runner } from "./runner";
import { DASHBOARD_KEY, discoverHosts, hostFor, installDashboardKey, listDirs, openPasswordSession, probeHost } from "./ssh";
import { newId, Store } from "./store";

type Json = Record<string, unknown>;

const json = (data: unknown, status = 200): Response => Response.json(data, { status });
const fail = (message: string, status = 400): Response => Response.json({ error: message }, { status });

class HttpError extends Error {
	constructor(
		message: string,
		readonly status: number,
	) {
		super(message);
	}
}
/** Handler errors are almost always invalid input (validation throws plain Errors). */
const errorResponse = (err: unknown): Response =>
	fail(err instanceof Error ? err.message : String(err), err instanceof HttpError ? err.status : 400);

const SERVICE_IDS = new Set(SERVICES.map(s => s.id));
const str = (v: unknown): string | undefined => (typeof v === "string" ? v.trim() : undefined);

export async function serve(port: number, hostname: string): Promise<void> {
	await adoptLoginShellPath();
	const store = await Store.load();
	if (store.needsResultBackfill) await backfillAnswers(store);
	const runner = new Runner(store);
	const localServices = (await probeHost(undefined)).services;
	const info: ServerInfo = { version: pkg.version, port, localServices, home: HOME };
	const sockets = new Set<ServerWebSocket<unknown>>();
	store.onChange(() => {
		const frame = JSON.stringify({ type: "state", state: store.snapshot() });
		for (const ws of sockets) ws.send(frame);
	});

	const allowedOrigins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`, `http://${hostname}:${port}`]);
	/**
	 * Agents run with real permissions, so a web page must not be able to drive this API.
	 * Mutations need a custom header (forces a CORS preflight that is never granted) and,
	 * when the browser sends one, a local Origin.
	 */
	const guard =
		<R extends Request>(handler: (req: R) => Response | Promise<Response>) =>
		async (req: R): Promise<Response> => {
			const origin = req.headers.get("origin");
			if (req.headers.get("x-omp-dash") !== "1" || (origin && !allowedOrigins.has(origin))) return fail("forbidden", 403);
			try {
				return await handler(req);
			} catch (err) {
				return errorResponse(err);
			}
		};

	const findAgent = (ref: string): Agent | undefined => {
		const { agents } = store.state;
		const lower = ref.toLowerCase();
		return (
			agents.find(a => a.id === ref) ??
			agents.find(a => a.name.toLowerCase() === lower) ??
			agents.find(a => a.name.toLowerCase().startsWith(lower))
		);
	};

	const validateAgentFields = (body: Json, base?: Agent): Omit<Agent, "id" | "createdAt"> => {
		const roleId = str(body.roleId) ?? base?.roleId ?? "dev";
		if (!store.state.roles.some(r => r.id === roleId)) throw new Error(`unknown role ${roleId}`);
		const service = (str(body.service) ?? base?.service ?? "claude") as ServiceId;
		if (!SERVICE_IDS.has(service)) throw new Error(`unknown service ${service}`);
		const hostId = str(body.hostId) ?? base?.hostId ?? LOCAL_HOST_ID;
		if (hostId !== LOCAL_HOST_ID && !store.state.hosts.some(h => h.id === hostId)) throw new Error(`unknown host ${hostId}`);
		const autonomy = (str(body.autonomy) ?? base?.autonomy ?? "safe") as Autonomy;
		if (autonomy !== "safe" && autonomy !== "full") throw new Error("autonomy must be safe or full");
		const others = store.state.agents.filter(a => a.id !== base?.id);
		const name = str(body.name) || base?.name || generateAgentName(roleId, others.map(a => a.name));
		return {
			name,
			roleId,
			service,
			hostId,
			autonomy,
			cwd: str(body.cwd) ?? base?.cwd ?? "",
			model: str(body.model) ?? base?.model,
			color: str(body.color) ?? base?.color ?? pickAgentColor(others.map(a => a.color)),
		};
	};

	/** `projectId` (UI) or `project` (CLI: folder name, case-insensitive). Empty means unfiled. */
	const projectFor = (body: Json): string | undefined => {
		const ref = str(body.projectId) || str(body.project);
		if (!ref) return undefined;
		const name = ref.toLowerCase();
		const project = store.state.projects.find(p => p.id === ref) ?? store.state.projects.find(p => p.name.toLowerCase() === name);
		if (!project) throw new Error(`no folder matches "${ref}"`);
		return project.id;
	};

	const projectName = (body: Json, self?: Project): string => {
		const name = str(body.name);
		if (!name) throw new Error("folder name is required");
		if (name.length > 60) throw new Error("folder name is too long (60 characters max)");
		const lower = name.toLowerCase();
		if (store.state.projects.some(p => p !== self && p.name.toLowerCase() === lower)) throw new Error(`a folder named "${name}" already exists`);
		return name;
	};

	const createTask = (body: Json): Task => {
		const agent = findAgent(String(body.agentId ?? body.agent ?? ""));
		if (!agent) throw new Error(`no agent matches "${body.agentId ?? body.agent ?? ""}"`);
		const prompt = str(body.prompt);
		if (!prompt) throw new Error("prompt is required");
		const projectId = projectFor(body);
		const task: Task = {
			id: newId(),
			agentId: agent.id,
			title: str(body.title) || prompt.split("\n")[0]!.slice(0, 80),
			prompt,
			status: "queued",
			createdAt: Date.now(),
			steps: [],
			activity: [],
			activityCount: 0,
			...(str(body.resumeSessionId) ? { resumeSessionId: str(body.resumeSessionId) } : {}),
			...(str(body.parentTaskId) ? { parentTaskId: str(body.parentTaskId) } : {}),
			...(projectId ? { projectId } : {}),
			...(str(body.resultId) ? { resultId: str(body.resultId) } : {}),
			...(body.background === true ? { background: true } : {}),
		};
		store.state.tasks.push(task);
		store.changed();
		runner.schedule();
		return task;
	};

	const taskOr404 = (id: string): Task => {
		const task = store.task(id);
		if (!task) throw new HttpError("task not found", 404);
		return task;
	};

	const validateRole = (body: Json, base?: Role): Omit<Role, "id"> => {
		const name = str(body.name) || base?.name;
		if (!name) throw new Error("role name is required");
		return {
			name,
			description: str(body.description) ?? base?.description ?? "",
			color: str(body.color) ?? base?.color ?? "#7aa2f7",
			glyph: (str(body.glyph) || base?.glyph || "●").slice(0, 2),
			delegates: typeof body.delegates === "boolean" ? body.delegates : (base?.delegates ?? false),
			...(base?.builtin ? { builtin: true } : {}),
		};
	};

	const validateHost = (body: Json, base?: Host): Omit<Host, "id"> => {
		const target = str(body.target) || base?.target;
		if (!target) throw new Error("ssh target is required (alias or user@host)");
		if (target.startsWith("-")) throw new Error("invalid ssh target");
		const port = body.port === undefined || body.port === "" ? base?.port : Number(body.port);
		return {
			name: str(body.name) || base?.name || target,
			target,
			...(port ? { port } : {}),
			...((str(body.identityFile) ?? base?.identityFile) ? { identityFile: str(body.identityFile) ?? base?.identityFile } : {}),
			...(base?.services ? { services: base.services } : {}),
			...(base?.check ? { check: base.check } : {}),
		};
	};

	const testHost = async (host: Host): Promise<Host> => {
		const res = await probeHost(host);
		host.services = res.services;
		host.check = { ok: res.ok, at: Date.now(), message: res.message };
		store.changed();
		return host;
	};

	const updateSlack = (body: Json): void => {
		const slack = store.state.settings.slack;
		const webhookUrl = str(body.webhookUrl) ?? slack.webhookUrl;
		if (webhookUrl && !/^https?:$/.test(URL.parse(webhookUrl)?.protocol ?? "")) throw new Error("webhook URL must be an http(s) URL");
		const requested = body.events;
		const events = Array.isArray(requested) ? NOTIFY_EVENTS.map(e => e.id).filter(id => requested.includes(id)) : slack.events;
		if (webhookUrl !== slack.webhookUrl) delete slack.last;
		Object.assign(slack, { webhookUrl, events });
	};

	const server = Bun.serve({
		port,
		hostname,
		development: process.env.OMP_DASH_DEV === "1",
		idleTimeout: 120,
		routes: {
			"/": index,
			"/api/health": { GET: () => json({ ok: true, version: pkg.version, pid: process.pid }) },
			"/api/info": { GET: () => json(info) },
			"/api/state": { GET: () => json(store.snapshot()) },
			"/api/names": {
				GET: req => {
					const url = new URL(req.url);
					const taken = store.state.agents.map(a => a.name);
					const n = Math.min(Number(url.searchParams.get("n") ?? 6), 20);
					const names = new Set<string>();
					while (names.size < n) names.add(generateAgentName(url.searchParams.get("role") ?? "", [...taken, ...names]));
					return json([...names]);
				},
			},

			"/api/agents": {
				GET: () => json(store.state.agents),
				POST: guard(async req => {
					const agent: Agent = { id: newId(), createdAt: Date.now(), ...validateAgentFields(await req.json()) };
					store.state.agents.push(agent);
					store.changed();
					return json(agent, 201);
				}),
			},
			"/api/agents/:id": {
				PATCH: guard(async req => {
					const agent = store.state.agents.find(a => a.id === req.params.id);
					if (!agent) return fail("agent not found", 404);
					Object.assign(agent, validateAgentFields(await req.json(), agent));
					store.changed();
					return json(agent);
				}),
				DELETE: guard(async req => {
					const id = req.params.id;
					for (const t of store.state.tasks.filter(t => t.agentId === id)) await runner.purge(t);
					store.state.tasks = store.state.tasks.filter(t => t.agentId !== id);
					store.state.agents = store.state.agents.filter(a => a.id !== id);
					store.changed();
					return json({ ok: true });
				}),
			},

			"/api/roles": {
				POST: guard(async req => {
					const role: Role = { id: newId(), ...validateRole(await req.json()) };
					store.state.roles.push(role);
					store.changed();
					return json(role, 201);
				}),
			},
			"/api/roles/:id": {
				PATCH: guard(async req => {
					const role = store.state.roles.find(r => r.id === req.params.id);
					if (!role) return fail("role not found", 404);
					Object.assign(role, validateRole(await req.json(), role));
					store.changed();
					return json(role);
				}),
				DELETE: guard(req => {
					const users = store.state.agents.filter(a => a.roleId === req.params.id);
					if (users.length) return fail(`role is used by ${users.map(a => a.name).join(", ")}`, 409);
					store.state.roles = store.state.roles.filter(r => r.id !== req.params.id);
					store.changed();
					return json({ ok: true });
				}),
			},

			"/api/hosts": {
				POST: guard(async req => {
					const host: Host = { id: newId(), ...validateHost(await req.json()) };
					store.state.hosts.push(host);
					store.changed();
					return json(await testHost(host), 201);
				}),
			},
			"/api/hosts/discover": { GET: async () => json(await discoverHosts()) },
			"/api/hosts/:id": {
				PATCH: guard(async req => {
					const host = store.state.hosts.find(h => h.id === req.params.id);
					if (!host) return fail("host not found", 404);
					const next = validateHost(await req.json(), host);
					for (const key of ["port", "identityFile"] as const) delete host[key];
					Object.assign(host, next);
					store.changed();
					return json(host);
				}),
				DELETE: guard(req => {
					const users = store.state.agents.filter(a => a.hostId === req.params.id);
					if (users.length) return fail(`host is used by ${users.map(a => a.name).join(", ")}`, 409);
					store.state.hosts = store.state.hosts.filter(h => h.id !== req.params.id);
					store.changed();
					return json({ ok: true });
				}),
			},
			"/api/hosts/:id/test": {
				POST: guard(async req => {
					const host = store.state.hosts.find(h => h.id === req.params.id);
					if (!host) return fail("host not found", 404);
					return json(await testHost(host));
				}),
			},
			/**
			 * Password login (`password`, optional `remember`): opens a shared session that later commands reuse, like
			 * Terminal or VS Code. `remember` also installs the dashboard's key, so the host never asks again. Nothing keeps the password.
			 */
			"/api/hosts/:id/password": {
				POST: guard(async req => {
					const host = store.state.hosts.find(h => h.id === req.params.id);
					if (!host) return fail("host not found", 404);
					const { password, remember } = (await req.json()) as Json;
					if (typeof password !== "string" || !password) return fail("password is required", 400);
					await openPasswordSession(host, password);
					if (remember === true) {
						await installDashboardKey(host);
						host.identityFile = DASHBOARD_KEY;
					}
					return json(await testHost(host));
				}),
			},
			/** Workspace picker; `:id` is a host id or "local". Guarded: it reveals the filesystem. */
			"/api/hosts/:id/dirs": {
				GET: guard(async req => {
					const path = new URL(req.url).searchParams.get("path") || "~";
					return json(await listDirs(hostFor(store.state.hosts, req.params.id), path));
				}),
			},

			"/api/tasks": {
				POST: guard(async req => json(createTask(await req.json()), 201)),
			},
			"/api/tasks/:id": {
				GET: req => {
					const task = store.task(req.params.id);
					return task ? json(task) : fail("task not found", 404);
				},
				DELETE: guard(async req => {
					const task = taskOr404(req.params.id);
					await runner.purge(task);
					store.state.tasks = store.state.tasks.filter(t => t.id !== task.id);
					store.changed();
					return json({ ok: true });
				}),
			},
			"/api/tasks/:id/cancel": {
				POST: guard(async req => {
					const task = taskOr404(req.params.id);
					await runner.cancel(task);
					return json(task);
				}),
			},
			"/api/tasks/:id/retry": {
				POST: guard(req => {
					const t = taskOr404(req.params.id);
					return json(
						createTask({ agentId: t.agentId, title: t.title, prompt: t.prompt, parentTaskId: t.parentTaskId, projectId: t.projectId, resultId: t.resultId, background: t.background }),
						201,
					);
				}),
			},
			"/api/tasks/:id/followup": {
				POST: guard(async req => {
					const t = taskOr404(req.params.id);
					const body = (await req.json()) as Json;
					const agent = store.state.agents.find(a => a.id === t.agentId);
					const resumable = SERVICES.find(s => s.id === agent?.service)?.supportsResume;
					if (!resumable || !t.sessionId) return fail("this task has no resumable session", 409);
					return json(
						createTask({
							agentId: t.agentId,
							prompt: body.prompt,
							title: body.title,
							resumeSessionId: t.sessionId,
							parentTaskId: t.id,
							projectId: t.projectId,
							resultId: t.resultId,
						}),
						201,
					);
				}),
			},
			"/api/tasks/:id/dispatch": {
				POST: guard(req => {
					const t = taskOr404(req.params.id);
					if (!t.dispatch?.length) return fail("task has no dispatch plan", 409);
					const created: Task[] = [];
					const unknown: string[] = [];
					for (const item of t.dispatch) {
						const agent = findAgent(item.agent);
						if (!agent) {
							unknown.push(item.agent);
							continue;
						}
						created.push(createTask({ agentId: agent.id, title: item.title, prompt: item.prompt, parentTaskId: t.id, projectId: t.projectId }));
					}
					t.dispatched = true;
					store.changed();
					return json({ created: created.map(c => c.id), unknown });
				}),
			},
			"/api/tasks/:id/log": {
				GET: async req => new Response(await runner.rawLog(taskOr404(req.params.id)), { headers: { "content-type": "text/plain" } }),
			},

			"/api/projects": {
				POST: guard(async req => {
					const project: Project = { id: newId(), name: projectName(await req.json()), createdAt: Date.now() };
					store.state.projects.push(project);
					store.changed();
					return json(project, 201);
				}),
			},
			"/api/projects/:id": {
				PATCH: guard(async req => {
					const project = store.state.projects.find(p => p.id === req.params.id);
					if (!project) return fail("folder not found", 404);
					project.name = projectName(await req.json(), project);
					store.changed();
					return json(project);
				}),
				/** Its tasks and results stay, unfiled. */
				DELETE: guard(req => {
					const id = req.params.id;
					if (!store.state.projects.some(p => p.id === id)) return fail("folder not found", 404);
					for (const item of [...store.state.tasks, ...store.state.results]) if (item.projectId === id) delete item.projectId;
					store.state.projects = store.state.projects.filter(p => p.id !== id);
					store.changed();
					return json({ ok: true });
				}),
			},

			"/api/hooks/:service": {
				POST: guard(async req => {
					const service = req.params.service as ServiceId;
					if (!SERVICE_IDS.has(service)) return fail("unknown service", 404);
					return json({ ok: ingestHook(store, service, await req.json()) });
				}),
			},
			"/api/external": {
				DELETE: guard(() => {
					store.state.external = store.state.external.filter(e => e.status !== "ended");
					store.changed();
					return json({ ok: true });
				}),
			},
			"/api/external/:id": {
				DELETE: guard(req => {
					store.state.external = store.state.external.filter(e => e.id !== decodeURIComponent(req.params.id));
					store.changed();
					return json({ ok: true });
				}),
			},

			"/api/settings/slack": {
				PATCH: guard(async req => {
					updateSlack(await req.json());
					store.changed();
					return json(store.state.settings.slack);
				}),
			},
			"/api/settings/slack/test": {
				POST: guard(async () => {
					if (!store.state.settings.slack.webhookUrl) return fail("set a webhook URL first", 409);
					// The outcome lands in settings.slack.last, which the UI shows under the form.
					return json(await sendTestMessage(store));
				}),
			},

			/** Markdown source of a result page; `?download` serves it as an attachment. */
			"/api/results/:id": {
				GET: req => {
					const page = store.state.results.find(r => r.id === req.params.id);
					if (!page) return fail("result not found", 404);
					const headers: Record<string, string> = { "content-type": "text/markdown; charset=utf-8" };
					if (new URL(req.url).searchParams.has("download")) {
						const name = downloadName(page);
						headers["content-disposition"] = `attachment; filename="${name.replace(/[^\x20-\x7e]|"/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`;
					}
					return new Response(Bun.file(resultFile(page.id)), { headers });
				},
				DELETE: guard(req => (deleteResult(store, req.params.id) ? json({ ok: true }) : fail("result not found", 404))),
				/** Move to a folder (`projectId`, empty for unfiled). Its task follows, so follow-ups land there too. */
				PATCH: guard(async req => {
					const page = store.state.results.find(r => r.id === req.params.id);
					if (!page) return fail("result not found", 404);
					const projectId = projectFor(await req.json());
					const task = store.task(page.taskId);
					for (const item of task ? [page, task] : [page]) {
						if (projectId) item.projectId = projectId;
						else delete item.projectId;
					}
					store.changed();
					return json(page);
				}),
			},
			/**
			 * Chat under a result page (`prompt`, optional `agentId`, `background`). Continues the chosen agent's newest
			 * session in this chat when its service can resume; otherwise starts a fresh run, which the runner hands
			 * the page's text (a chat message without a session to resume is a hand-off).
			 */
			"/api/results/:id/chat": {
				POST: guard(async req => {
					const page = store.state.results.find(r => r.id === req.params.id);
					if (!page) return fail("result not found", 404);
					const body = (await req.json()) as Json;
					const ref = str(body.agentId) || page.agentId;
					const agent = findAgent(ref);
					if (!agent) return fail(`no agent matches "${ref}"`, 404);
					const prompt = str(body.prompt);
					if (!prompt) return fail("prompt is required", 400);
					const message = {
						agentId: agent.id,
						title: prompt.split("\n")[0]!.slice(0, 80),
						resultId: page.id,
						projectId: page.projectId,
						background: body.background === true,
					};
					const resumable = SERVICES.find(s => s.id === agent.service)?.supportsResume;
					const anchor = resumable ? resultChat(store.state.tasks, page).findLast(t => t.agentId === agent.id && t.sessionId) : undefined;
					return json(
						createTask(anchor ? { ...message, prompt, resumeSessionId: anchor.sessionId, parentTaskId: anchor.id } : { ...message, prompt, parentTaskId: page.taskId }),
						201,
					);
				}),
			},
		},
		fetch(req, srv) {
			const url = new URL(req.url);
			if (url.pathname === "/ws") {
				const origin = req.headers.get("origin");
				if (origin && !allowedOrigins.has(origin)) return fail("forbidden", 403);
				if (srv.upgrade(req)) return undefined;
				return fail("websocket upgrade failed");
			}
			return fail("not found", 404);
		},
		error: errorResponse,
		websocket: {
			open(ws) {
				sockets.add(ws);
				ws.send(JSON.stringify({ type: "info", info }));
				ws.send(JSON.stringify({ type: "state", state: store.snapshot() }));
			},
			message() {},
			close(ws) {
				sockets.delete(ws);
			},
		},
	});

	runner.resume();
	const shutdown = () => {
		runner.stopAll();
		store.flush();
		setTimeout(() => process.exit(0), 150);
	};
	process.on("SIGINT", shutdown);
	process.on("SIGTERM", shutdown);
	console.log(`omp-dash ${pkg.version} listening on http://${server.hostname}:${server.port}`);
}
