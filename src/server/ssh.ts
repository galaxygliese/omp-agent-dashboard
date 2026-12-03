import { chmodSync, closeSync, existsSync, mkdirSync, openSync, rmSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { type Host, LOCAL_HOST_ID, type ServiceId, SERVICES } from "../shared/types";
import { DATA_DIR, HOME, SCRIPT_PATH_PRELUDE, SSH_BIN } from "./env";
import { hostPath, shq } from "./services";

const KEY_DIR = join(DATA_DIR, "ssh");
/** Socket of the shared connection a password login keeps open (`ControlMaster`); every other command rides on it. */
const controlPath = (host: Host): string => join(KEY_DIR, `cm-${host.id}`);

/** Background runs can't answer prompts: fail instead of asking. An open password session still serves them. */
const PROMPTLESS = ["-o", "BatchMode=yes", "-o", "ControlMaster=no"];

function sshArgs(host: Host, auth = PROMPTLESS): string[] {
	const args = [
		...auth,
		"-o", "ConnectTimeout=10",
		"-o", "ServerAliveInterval=30",
		"-o", `ControlPath=${controlPath(host)}`,
	];
	if (host.port) args.push("-p", String(host.port));
	if (host.identityFile) args.push("-i", host.identityFile.replace(/^~(?=\/)/, HOME));
	args.push(host.target);
	return args;
}

const sessionOpen = async (host: Host): Promise<boolean> =>
	(await Bun.spawn([SSH_BIN, "-o", `ControlPath=${controlPath(host)}`, "-O", "check", host.target], { stdout: "ignore", stderr: "ignore" }).exited) === 0;

/**
 * Logs in with the user's password and keeps that login open as a shared connection, the way Terminal or VS Code
 * keep a session: Test, Browse and task runs reuse it without asking. It lasts until the network drops or the host
 * goes away; the next command then fails and the user logs in again. The password reaches ssh only through an
 * askpass helper's environment and is never written anywhere.
 */
export async function openPasswordSession(host: Host, password: string): Promise<void> {
	mkdirSync(KEY_DIR, { recursive: true, mode: 0o700 });
	const socket = controlPath(host);
	if (existsSync(socket)) {
		if (await sessionOpen(host)) return;
		rmSync(socket, { force: true });
	}
	const askpass = join(KEY_DIR, "askpass.sh");
	await Bun.write(askpass, `#!/bin/sh\nprintf '%s\\n' "$OMP_DASH_SSH_PASSWORD"\n`);
	chmodSync(askpass, 0o700);
	const passwordAuth = [
		"-o", "ControlMaster=yes",
		"-o", "ControlPersist=yes",
		"-o", "PreferredAuthentications=keyboard-interactive,password",
		"-o", "NumberOfPasswordPrompts=1",
		// The user is connecting on purpose, as `ssh` in Terminal would after "yes"; a changed host key still fails.
		"-o", "StrictHostKeyChecking=accept-new",
		// Detach once logged in. stderr goes to a file: the detached connection keeps it open, a pipe would never end.
		"-N", "-f",
	];
	const log = `${socket}.log`;
	const fd = openSync(log, "w", 0o600);
	const proc = Bun.spawn([SSH_BIN, ...sshArgs(host, passwordAuth)], {
		stdin: "ignore",
		stdout: "ignore",
		stderr: fd,
		env: { ...process.env, SSH_ASKPASS: askpass, SSH_ASKPASS_REQUIRE: "force", OMP_DASH_SSH_PASSWORD: password },
	});
	closeSync(fd);
	const timer = setTimeout(() => proc.kill(), 30_000);
	const code = await proc.exited;
	clearTimeout(timer);
	if (code !== 0) {
		const stderr = await Bun.file(log).text();
		if (/Permission denied \(/.test(stderr)) throw new Error("wrong password, or this host doesn't accept password logins");
		throw new Error(stderr.trim().split("\n").pop() || `login failed (exit ${code})`);
	}
	// The detached connection starts listening a moment after the login returns.
	for (let i = 0; i < 20 && !(await sessionOpen(host)); i++) await Bun.sleep(100);
}

/** The dashboard's own key, for "remember": installed on the host so it never needs the password again. */
export const DASHBOARD_KEY = join(KEY_DIR, "id_ed25519");

/** Adds the dashboard's key (generated without a passphrase on first use: runs are unattended) to the host's authorized_keys. */
export async function installDashboardKey(host: Host): Promise<void> {
	if (!existsSync(DASHBOARD_KEY)) {
		mkdirSync(KEY_DIR, { recursive: true, mode: 0o700 });
		const gen = Bun.spawn(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", `omp-dash@${hostname()}`, "-f", DASHBOARD_KEY], { stdout: "ignore", stderr: "pipe" });
		if ((await gen.exited) !== 0) throw new Error(`could not create a key: ${(await new Response(gen.stderr).text()).trim()}`);
	}
	const pub = (await Bun.file(`${DASHBOARD_KEY}.pub`).text()).trim();
	const { code, stderr } = await runScript(
		host,
		`umask 077; mkdir -p ~/.ssh && touch ~/.ssh/authorized_keys && { grep -qxF ${shq(pub)} ~/.ssh/authorized_keys || printf '%s\\n' ${shq(pub)} >> ~/.ssh/authorized_keys; }`,
	);
	if (code !== 0) throw new Error(`could not install the key: ${stderr.trim().split("\n").pop() || `exit ${code}`}`);
}

/**
 * Runs a POSIX sh script on the host. The script travels over stdin (`sh -s`), so nothing is
 * re-quoted through the remote login shell, whatever shell (bash, zsh, fish) the user has.
 */
export function spawnScript(host: Host | undefined, script: string) {
	const cmd = host ? [SSH_BIN, ...sshArgs(host), "sh -s"] : ["sh", "-s"];
	return Bun.spawn(cmd, { stdin: Buffer.from(script), stdout: "pipe", stderr: "pipe" });
}

export interface ScriptResult {
	code: number;
	stdout: string;
	stderr: string;
}

export async function runScript(host: Host | undefined, script: string, timeoutMs = 20_000): Promise<ScriptResult> {
	const proc = spawnScript(host, script);
	const timer = setTimeout(() => proc.kill(), timeoutMs);
	const [stdout, stderr, code] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	clearTimeout(timer);
	// Without an open password session, a password-only host answers a bare "Permission denied"; say what to do
	// (same line: some callers show only the last one).
	if (host && code === 255 && /Permission denied \(/.test(stderr)) {
		return { code, stdout, stderr: `${stderr.trimEnd()} ${host.name} needs your password: use "Log in with password" to connect.` };
	}
	return { code, stdout, stderr };
}

export async function probeHost(host: Host | undefined): Promise<{ ok: boolean; services: ServiceId[]; message: string }> {
	const script = `${SCRIPT_PATH_PRELUDE}
for s in ${SERVICES.map(s => s.bin).join(" ")}; do command -v "$s" >/dev/null 2>&1 && echo "svc:$s"; done
echo "sys:$(uname -sm)"`;
	try {
		const { code, stdout, stderr } = await runScript(host, script, 15_000);
		if (code !== 0) return { ok: false, services: [], message: stderr.trim().split("\n").pop() || `exit ${code}` };
		const services = stdout
			.split("\n")
			.filter(l => l.startsWith("svc:"))
			.map(l => l.slice(4) as ServiceId);
		const sys = stdout.match(/^sys:(.*)$/m)?.[1] ?? "";
		return { ok: true, services, message: `${sys} · ${services.length ? services.join(", ") : "no agent CLIs found"}` };
	} catch (err) {
		return { ok: false, services: [], message: String(err) };
	}
}

export interface HostCandidate {
	name: string;
	target: string;
	port?: number;
	identityFile?: string;
	source: "ssh-config" | "omp";
}

/** Concrete `Host` aliases from ~/.ssh/config and hosts saved in omp's ~/.omp/ssh.json. */
export async function discoverHosts(): Promise<HostCandidate[]> {
	const found: HostCandidate[] = [];
	const sshConfig = Bun.file(join(HOME, ".ssh", "config"));
	if (await sshConfig.exists()) {
		for (const line of (await sshConfig.text()).split("\n")) {
			const m = line.match(/^\s*Host\s+(.+)$/i);
			if (!m) continue;
			for (const alias of m[1]!.trim().split(/\s+/)) {
				if (/[*?!]/.test(alias)) continue;
				found.push({ name: alias, target: alias, source: "ssh-config" });
			}
		}
	}
	const ompSsh = Bun.file(join(HOME, ".omp", "ssh.json"));
	if (await ompSsh.exists()) {
		try {
			const { hosts = {} } = (await ompSsh.json()) as { hosts?: Record<string, Record<string, unknown>> };
			for (const [name, h] of Object.entries(hosts)) {
				const hostname = String(h.host ?? h.hostname ?? name);
				const user = h.user ?? h.username;
				found.push({
					name,
					target: user ? `${user}@${hostname}` : hostname,
					port: typeof h.port === "number" ? h.port : undefined,
					identityFile: (h.identityFile ?? h.keyPath ?? h.key) as string | undefined,
					source: "omp",
				});
			}
		} catch {
			// malformed omp ssh.json: nothing to import
		}
	}
	return found;
}

export interface DirListing {
	/** Absolute, symlink-resolved path. */
	path: string;
	home: string;
	/** Visible subdirectories, sorted. */
	dirs: string[];
}

/** Lists the subdirectories of `path` (`~`, `~/…` or absolute) on the host, for the workspace picker. */
export async function listDirs(host: Host | undefined, path: string): Promise<DirListing> {
	const script = `p=${hostPath(path)}
cd -P -- "$p" 2>/dev/null || { echo "no such directory: $p" >&2; exit 3; }
pwd; (cd -P -- "$HOME" && pwd) 2>/dev/null || echo "$HOME"
for d in *; do [ -d "$d" ] && printf '%s\\n' "$d"; done
exit 0`;
	const { code, stdout, stderr } = await runScript(host, script, 15_000);
	if (code !== 0) throw new Error(stderr.trim() || `listing failed (exit ${code})`);
	const [cwd = "", home = "", ...dirs] = stdout.split("\n").filter(Boolean);
	return { path: cwd, home, dirs };
}

/** Reads up to `maxBytes` of a file on the host; relative paths resolve against `cwd`. */
export async function readHostFile(host: Host | undefined, cwd: string, path: string, maxBytes: number): Promise<string> {
	const script = `cd ${hostPath(cwd)} 2>/dev/null || { echo "workspace not found: ${cwd.replaceAll('"', "")}" >&2; exit 4; }
f=${hostPath(path)}
[ -f "$f" ] || { echo "file not found" >&2; exit 3; }
head -c ${maxBytes} -- "$f"`;
	const { code, stdout, stderr } = await runScript(host, script, 30_000);
	if (code !== 0) throw new Error(stderr.trim() || `read failed (exit ${code})`);
	return stdout;
}

/** `undefined` means the local machine; an unknown remote id throws rather than silently running locally. */
export function hostFor(hosts: Host[], hostId: string): Host | undefined {
	if (hostId === LOCAL_HOST_ID) return undefined;
	const host = hosts.find(h => h.id === hostId);
	if (!host) throw new Error(`Unknown host "${hostId}"`);
	return host;
}
