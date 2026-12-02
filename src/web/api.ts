import { useEffect, useState } from "react";
import type { ServerInfo, ServerMessage, State } from "../shared/types";

export async function api<T = unknown>(path: string, method = "GET", body?: unknown): Promise<T> {
	const res = await fetch(path, {
		method,
		headers: { "content-type": "application/json", "x-omp-dash": "1" },
		...(body !== undefined ? { body: JSON.stringify(body) } : {}),
	});
	const text = await res.text();
	const data = text ? JSON.parse(text) : undefined;
	if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
	return data as T;
}

export interface Live {
	state: State | undefined;
	info: ServerInfo | undefined;
	connected: boolean;
}

/** Server state over a WebSocket; reconnects with backoff while the server restarts. */
export function useLiveState(): Live {
	const [live, setLive] = useState<Live>({ state: undefined, info: undefined, connected: false });
	useEffect(() => {
		let ws: WebSocket | undefined;
		let retry: Timer | undefined;
		let closed = false;
		let delay = 500;
		const connect = () => {
			ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
			ws.onopen = () => {
				delay = 500;
				setLive(l => ({ ...l, connected: true }));
			};
			ws.onmessage = ev => {
				const msg = JSON.parse(ev.data) as ServerMessage;
				if (msg.type === "state") setLive(l => ({ ...l, state: msg.state }));
				else if (msg.type === "info") setLive(l => ({ ...l, info: msg.info }));
			};
			ws.onclose = () => {
				setLive(l => ({ ...l, connected: false }));
				if (closed) return;
				retry = setTimeout(connect, delay);
				delay = Math.min(delay * 2, 5000);
			};
		};
		connect();
		return () => {
			closed = true;
			clearTimeout(retry);
			ws?.close();
		};
	}, []);
	return live;
}
