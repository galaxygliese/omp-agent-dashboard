import { type FormEvent, useState } from "react";
import { NOTIFY_EVENTS, type NotifyEvent, type State } from "../shared/types";
import { api } from "./api";
import { ago, Frame, Spinner } from "./ui";

export function SettingsView({ state }: { state: State }) {
	const slack = state.settings.slack;
	const [url, setUrl] = useState(slack.webhookUrl);
	const [events, setEvents] = useState<NotifyEvent[]>(slack.events);
	const [busy, setBusy] = useState<"" | "save" | "test">("");
	const [error, setError] = useState("");
	const dirty = url.trim() !== slack.webhookUrl || events.join() !== slack.events.join();

	const save = async (test: boolean) => {
		setBusy(test ? "test" : "save");
		setError("");
		try {
			await api("/api/settings/slack", "PATCH", { webhookUrl: url, events });
			if (test) await api("/api/settings/slack/test", "POST");
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e));
		} finally {
			setBusy("");
		}
	};
	const submit = (e: FormEvent) => {
		e.preventDefault();
		void save(false);
	};
	// Kept in NOTIFY_EVENTS order so `dirty` compares like for like with the server's list.
	const toggle = (id: NotifyEvent, on: boolean) => setEvents(NOTIFY_EVENTS.map(e => e.id).filter(e => (e === id ? on : events.includes(e))));

	return (
		<div className="view">
			<div className="toolbar">
				<p className="muted">Integrations. Settings are stored in ~/.omp-dash/state.json on this Mac.</p>
			</div>
			<div className="settings">
				<Frame
					title="# Slack"
					accent={slack.last ? (slack.last.ok ? "var(--success)" : "var(--error)") : undefined}
					right={slack.webhookUrl ? <span className="ok">● on</span> : <span className="dim">off</span>}
				>
					<form className="form" onSubmit={submit}>
						<p className="muted small">
							Posts task results and input requests to a channel through an{" "}
							<a href="https://api.slack.com/messaging/webhooks" target="_blank" rel="noreferrer">
								incoming webhook
							</a>
							.
						</p>
						<label>
							<span>Webhook URL</span>
							<input type="url" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://hooks.slack.com/services/T…/B…/…" spellCheck={false} />
						</label>
						<div className="row wrap">
							{NOTIFY_EVENTS.map(ev => (
								<label className="check" key={ev.id}>
									<input type="checkbox" checked={events.includes(ev.id)} onChange={e => toggle(ev.id, e.target.checked)} />
									<span>{ev.label}</span>
								</label>
							))}
						</div>
						{slack.last && (
							<div className={`small ${slack.last.ok ? "dim" : "err"}`}>
								{slack.last.ok ? "✔ last message delivered" : `✘ ${slack.last.message}`} · {ago(slack.last.at)}
							</div>
						)}
						{error && <div className="error-box">{error}</div>}
						<footer className="form-foot">
							<span className="spacer" />
							<button type="button" className="ghost" disabled={!url.trim() || busy !== ""} onClick={() => void save(true)}>
								{busy === "test" ? <Spinner /> : "Send test"}
							</button>
							<button type="submit" className="primary" disabled={!dirty || busy !== ""}>
								Save
							</button>
						</footer>
					</form>
				</Frame>
			</div>
		</div>
	);
}
