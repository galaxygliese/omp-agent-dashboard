import { join } from "node:path";
import { type Host, LOCAL_HOST_ID, type ServiceId, SERVICES } from "../shared/types";
import { HOME, SCRIPT_PATH_PRELUDE, SSH_BIN } from "./env";
import { hostPath } from "./services";

function sshArgs(host: Host): string[] {
	const args = [
		"-o", "BatchMode=yes",
		"-o", "ConnectTimeout=10",
		"-o", "ServerAliveInterval=30",
	];
	if (host.port) args.push("-p", String(host.port));
	if (host.identityFile) args.push("-i", host.identityFile.replace(/^~(?=\/)/, HOME));
	args.push(host.target, "sh -s");
	return args;
}

/**
 * Runs a POSIX sh script on the host. The script travels over stdin (`sh -s`), so nothing is
 * re-quoted through the remote login shell, whatever shell (bash, zsh, fish) the user has.
 */
export function spawnScript(host: Host | undefined, script: string) {
	const cmd = host ? [SSH_BIN, ...sshArgs(host)] : ["sh", "-s"];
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
