// Lists the licenses of every package that ships in the app (the runtime dependency closure)
// and fails if one is copyleft or undeclared. Dev-only tooling (typescript, @types) is not shipped.
import { join } from "node:path";
import pkg from "../package.json";

const PERMISSIVE: Record<string, true> = {
	MIT: true,
	ISC: true,
	"BSD-2-Clause": true,
	"BSD-3-Clause": true,
	"Apache-2.0": true,
	"0BSD": true,
	"CC0-1.0": true,
	Unlicense: true,
	"BlueOak-1.0.0": true,
};

interface Manifest {
	name: string;
	license?: string;
	dependencies?: Record<string, string>;
}

const root = join(import.meta.dir, "..");
const seen = new Map<string, string>();

async function walk(name: string, from: string): Promise<void> {
	if (seen.has(name)) return;
	// Node resolution: a nested node_modules wins over the hoisted copy.
	for (const dir of [join(from, "node_modules", name), join(root, "node_modules", name)]) {
		const file = Bun.file(join(dir, "package.json"));
		if (!(await file.exists())) continue;
		const manifest = (await file.json()) as Manifest;
		seen.set(name, manifest.license ?? "UNDECLARED");
		for (const dep of Object.keys(manifest.dependencies ?? {})) await walk(dep, dir);
		return;
	}
	seen.set(name, "NOT INSTALLED");
}

for (const dep of Object.keys(pkg.dependencies)) await walk(dep, root);

const byLicense = new Map<string, string[]>();
for (const [name, license] of seen) byLicense.set(license, [...(byLicense.get(license) ?? []), name]);
for (const [license, names] of [...byLicense].sort((a, b) => b[1].length - a[1].length)) {
	console.log(`${license.padEnd(14)} ${String(names.length).padStart(4)}  ${license === "MIT" ? "" : names.join(", ")}`);
}
const problems = [...seen].filter(([, license]) => !PERMISSIVE[license]);
if (problems.length) {
	console.error(`\n✘ not permissive: ${problems.map(([n, l]) => `${n} (${l})`).join(", ")}`);
	process.exit(1);
}
console.log(`\n✔ ${seen.size} runtime packages, all permissive and MIT-compatible`);
