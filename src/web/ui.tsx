import { type ReactNode, useEffect, useState } from "react";
import type { Step, TaskStatus } from "../shared/types";

const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
let tick = 0;
const subscribers = new Set<(n: number) => void>();
setInterval(() => {
	tick = (tick + 1) % FRAMES.length;
	for (const s of subscribers) s(tick);
}, 90);

export function Spinner({ color }: { color?: string }) {
	const [frame, setFrame] = useState(tick);
	useEffect(() => {
		subscribers.add(setFrame);
		return () => void subscribers.delete(setFrame);
	}, []);
	return (
		<span className="spinner" style={color ? { color } : undefined}>
			{FRAMES[frame]}
		</span>
	);
}

const STATUS_GLYPH: Record<TaskStatus, string> = { queued: "○", running: "", done: "✔", failed: "✘", cancelled: "⊘" };

export function StatusIcon({ status }: { status: TaskStatus }) {
	if (status === "running") return <Spinner color="var(--accent)" />;
	return <span className={`status-icon s-${status}`}>{STATUS_GLYPH[status]}</span>;
}

export function StepGlyph({ status }: { status: Step["status"] }) {
	if (status === "completed") return <span className="step-glyph done">✔</span>;
	if (status === "in_progress") return <Spinner color="var(--warning)" />;
	return <span className="step-glyph pending">○</span>;
}

export function progressOf(steps: Step[]): { done: number; total: number; pct: number } {
	const done = steps.filter(s => s.status === "completed").length;
	return { done, total: steps.length, pct: steps.length ? Math.round((done / steps.length) * 100) : 0 };
}

/** Segmented bar: one cell per step, like omp's todo HUD. */
export function StepBar({ steps, color }: { steps: Step[]; color?: string }) {
	if (!steps.length) return null;
	return (
		<div className="stepbar">
			{steps.map((s, i) => (
				<span key={i} className={`cell ${s.status}`} style={s.status === "completed" && color ? { background: color } : undefined} title={s.text} />
			))}
		</div>
	);
}

export function Frame({ title, right, children, className = "", accent }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; accent?: string }) {
	return (
		<section className={`frame ${className}`} style={accent ? ({ "--frame-accent": accent } as React.CSSProperties) : undefined}>
			{(title || right) && (
				<header className="frame-head">
					{title && <span className="frame-title">{title}</span>}
					{right && <span className="frame-right">{right}</span>}
				</header>
			)}
			{children}
		</section>
	);
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [onClose]);
	return (
		<div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}>
			<div className={`modal ${wide ? "wide" : ""}`}>
				<header className="modal-head">
					<span>
						<span className="accent">╭─</span> {title}
					</span>
					<button className="ghost" onClick={onClose} aria-label="Close">
						esc
					</button>
				</header>
				<div className="modal-body">{children}</div>
			</div>
		</div>
	);
}

export function ago(ts: number | undefined): string {
	if (!ts) return "";
	const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
	if (s < 60) return `${s}s ago`;
	if (s < 3600) return `${Math.floor(s / 60)}m ago`;
	if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
	return `${Math.floor(s / 86400)}d ago`;
}

export function duration(from?: number, to?: number): string {
	if (!from) return "";
	const s = Math.max(0, Math.round(((to ?? Date.now()) - from) / 1000));
	if (s < 60) return `${s}s`;
	if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
	return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

/** Re-render every second while something is running (elapsed timers, "ago" labels). */
export function useClock(active: boolean): void {
	const [, set] = useState(0);
	useEffect(() => {
		if (!active) return;
		const id = setInterval(() => set(n => n + 1), 1000);
		return () => clearInterval(id);
	}, [active]);
}

export const fmtCost = (usd?: number): string => (usd ? `$${usd < 0.01 ? usd.toFixed(4) : usd.toFixed(2)}` : "");
export const fmtTokens = (n?: number): string => (!n ? "" : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M tok` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k tok` : `${n} tok`);
