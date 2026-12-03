import {useSyncExternalStore} from "react";
import type {
	AppConfig,
	ClientMessage,
	DiscoveredConsole,
	ServerMessage,
	StripState,
	WingStatus,
} from "../shared/types";
import {pushMeterFrame} from "./meters";

export type AppState = {
	connected: boolean;
	config: AppConfig | null;
	strips: Record<string, StripState>;
	status: WingStatus | null;
	discovery: {
		running: boolean;
		consoles: DiscoveredConsole[];
		error?: string;
	} | null;
	configError: string | null;
	version: string;
};

let state: AppState = {
	connected: false,
	config: null,
	strips: {},
	status: null,
	discovery: null,
	configError: null,
	version: "",
};

const listeners = new Set<() => void>();
const setState = (patch: Partial<AppState>) => {
	state = {...state, ...patch};
	for (const l of listeners) l();
};

export const useAppState = <T>(selector: (s: AppState) => T): T =>
	useSyncExternalStore(
		(cb) => {
			listeners.add(cb);
			return () => listeners.delete(cb);
		},
		() => selector(state),
	);

let ws: WebSocket | null = null;

const handle = (msg: ServerMessage) => {
	switch (msg.type) {
		case "hello": {
			const strips: Record<string, StripState> = {};
			for (const s of msg.strips) strips[`${s.kind}:${s.index}`] = s;
			setState({
				config: msg.config,
				strips,
				status: msg.status,
				version: msg.version,
			});
			break;
		}
		case "config":
			setState({config: msg.config, configError: null});
			break;
		case "strips": {
			const strips = {...state.strips};
			for (const s of msg.strips) strips[`${s.kind}:${s.index}`] = s;
			setState({strips});
			break;
		}
		case "meters":
			pushMeterFrame(msg.frame);
			break;
		case "status": {
			// 接続先が変わったら前の卓の値を捨てる
			const reset = state.status && state.status.address !== msg.status.address;
			setState(reset ? {status: msg.status, strips: {}} : {status: msg.status});
			break;
		}
		case "discovery":
			setState({
				discovery: {running: false, consoles: msg.consoles, error: msg.error},
			});
			break;
		case "configError":
			setState({configError: msg.message});
			break;
	}
};

export const connect = () => {
	const proto = location.protocol === "https:" ? "wss" : "ws";
	const sock = new WebSocket(`${proto}://${location.host}/ws`);
	ws = sock;
	sock.onopen = () => setState({connected: true});
	sock.onmessage = (ev) => {
		try {
			handle(JSON.parse(String(ev.data)) as ServerMessage);
		} catch (err) {
			console.error(err);
		}
	};
	sock.onclose = () => {
		if (ws === sock) ws = null;
		setState({connected: false});
		setTimeout(connect, 1000);
	};
};

const send = (msg: ClientMessage) => {
	if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
};

export const saveConfig = (config: AppConfig) =>
	send({type: "setConfig", config});

export const discover = () => {
	setState({discovery: {running: true, consoles: []}});
	send({type: "discover"});
};
