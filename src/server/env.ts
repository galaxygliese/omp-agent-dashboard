import { homedir } from "node:os";
import { join } from "node:path";

export const HOME = homedir();
export const DATA_DIR = process.env.OMP_DASH_HOME ?? join(HOME, ".omp-dash");
export const DEFAULT_PORT = Number(process.env.OMP_DASH_PORT ?? 7420);
export const SSH_BIN = process.env.OMP_DASH_SSH ?? "ssh";

/** Prepended in every run script: GUI apps and non-interactive ssh shells miss user-installed CLIs. */
export const SCRIPT_PATH_PRELUDE = [
	'PATH="$HOME/.local/bin:$HOME/.bun/bin:$HOME/.cargo/bin:$HOME/.npm-global/bin:$HOME/.volta/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"',
	'for d in "$HOME"/.nvm/versions/node/*/bin; do [ -d "$d" ] && PATH="$d:$PATH"; done',
	"export PATH",
].join("\n");

/**
 * Apps launched from Finder get launchd's minimal PATH. Adopt the login shell's PATH so
 * locally spawned agents find `claude`, `codex`, `omp` the same way a terminal would.
 */
export async function adoptLoginShellPath(): Promise<void> {
	const shell = process.env.SHELL || "/bin/zsh";
	try {
		const proc = Bun.spawn([shell, "-ilc", 'printf "__PATH__%s" "$PATH"'], {
			stdin: "ignore",
			stdout: "pipe",
			stderr: "ignore",
		});
		const timer = setTimeout(() => proc.kill(), 4000);
		const out = await new Response(proc.stdout).text();
		clearTimeout(timer);
		const path = out.split("__PATH__")[1]?.trim();
		if (path) process.env.PATH = path;
	} catch {
		// keep inherited PATH
	}
}
