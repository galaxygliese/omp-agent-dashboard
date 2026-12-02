const ADJECTIVES = [
	"Nimble", "Quiet", "Cosmic", "Velvet", "Iron", "Lucky", "Neon", "Silent", "Brisk", "Clever",
	"Amber", "Lunar", "Solar", "Rapid", "Mellow", "Bold", "Crimson", "Frosty", "Golden", "Hidden",
	"Jade", "Kinetic", "Misty", "Noble", "Obsidian", "Polar", "Quantum", "Rustic", "Sly", "Tidal",
];

const NOUNS_BY_ROLE: Record<string, string[]> = {
	manager: ["Atlas", "Helm", "Compass", "Captain", "Orbit", "Keystone", "Beacon", "Conductor", "Anchor", "Marshal"],
	dev: ["Kernel", "Forge", "Lambda", "Vector", "Compiler", "Stack", "Daemon", "Socket", "Patch", "Thread"],
	marketer: ["Echo", "Spark", "Herald", "Buzz", "Megaphone", "Pulse", "Signal", "Banner", "Comet", "Hook"],
	reviewer: ["Lens", "Sentinel", "Auditor", "Hawk", "Prism", "Warden", "Critic", "Scope", "Gauge", "Owl"],
	designer: ["Pixel", "Palette", "Canvas", "Bezier", "Glyph", "Prism", "Kerning", "Swatch", "Sketch", "Gradient"],
	researcher: ["Scout", "Oracle", "Atlas", "Index", "Sage", "Probe", "Archive", "Cipher", "Lantern", "Compass"],
	writer: ["Quill", "Ink", "Verse", "Fable", "Draft", "Scribe", "Margin", "Ledger", "Story", "Prose"],
	ops: ["Pager", "Uptime", "Harbor", "Pipeline", "Shepherd", "Gauge", "Relay", "Bastion", "Router", "Cron"],
};

const GENERIC = ["Fox", "Raven", "Otter", "Lynx", "Falcon", "Badger", "Heron", "Wolf", "Moth", "Koi", "Orca", "Ibis"];

function pick<T>(list: readonly T[]): T {
	return list[Math.floor(Math.random() * list.length)]!;
}

/** Role-themed "Adjective Noun" name, unique against `taken` (case-insensitive). */
export function generateAgentName(roleId: string, taken: Iterable<string> = []): string {
	const used = new Set([...taken].map(n => n.toLowerCase()));
	const nouns = [...(NOUNS_BY_ROLE[roleId] ?? []), ...GENERIC];
	for (let i = 0; i < 200; i++) {
		const name = `${pick(ADJECTIVES)} ${pick(nouns)}`;
		if (!used.has(name.toLowerCase())) return name;
	}
	return `${pick(ADJECTIVES)} ${pick(nouns)} ${Math.floor(Math.random() * 900 + 100)}`;
}

export const AGENT_COLORS = ["#7aa2f7", "#9ece6a", "#e0af68", "#bb9af7", "#7dcfff", "#ff9e64", "#f7768e", "#73daca"];

export function pickAgentColor(used: Iterable<string>): string {
	const counts = new Map(AGENT_COLORS.map(c => [c, 0]));
	for (const c of used) if (counts.has(c)) counts.set(c, counts.get(c)! + 1);
	const min = Math.min(...counts.values());
	return pick(AGENT_COLORS.filter(c => counts.get(c) === min));
}
