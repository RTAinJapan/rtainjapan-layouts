import dgram from "node:dgram";
import os from "node:os";
import type {DiscoveredConsole} from "../shared/types";

/**
 * LAN 上の WING を探す。UDP 2222 に "WING?" を投げると
 * "WING,<ip>,<name>,<model>,<serial>,<firmware>" が返ってくる。
 */
export const discoverWing = (timeoutMs = 1500): Promise<DiscoveredConsole[]> =>
	new Promise((resolve, reject) => {
		const sock = dgram.createSocket("udp4");
		const found = new Map<string, DiscoveredConsole>();
		let done = false;
		const finish = (err?: Error) => {
			if (done) return;
			done = true;
			try {
				sock.close();
			} catch {
				/* noop */
			}
			if (err && found.size === 0) reject(err);
			else resolve([...found.values()]);
		};

		sock.on("message", (msg, rinfo) => {
			const text = msg.toString("utf8").replace(/\0+$/, "");
			if (!text.startsWith("WING,")) return;
			const [, ip, name, model, serial, firmware] = text.split(",");
			found.set(rinfo.address, {
				ip: ip || rinfo.address,
				name: name ?? "",
				model: model ?? "",
				serial: serial ?? "",
				firmware: firmware ?? "",
			});
		});
		sock.on("error", (err) => finish(err));
		sock.bind(0, () => {
			sock.setBroadcast(true);
			const probe = Buffer.from("WING?");
			for (const addr of broadcastAddresses()) {
				sock.send(probe, 2222, addr, () => undefined);
			}
			setTimeout(() => finish(), timeoutMs);
		});
	});

/** 255.255.255.255 に加えて各 NIC のサブネットブロードキャスト */
const broadcastAddresses = (): string[] => {
	const out = new Set<string>(["255.255.255.255"]);
	for (const list of Object.values(os.networkInterfaces())) {
		for (const ni of list ?? []) {
			if (ni.family !== "IPv4" || ni.internal) continue;
			const ip = ni.address.split(".").map(Number);
			const mask = ni.netmask.split(".").map(Number);
			if (ip.length !== 4 || mask.length !== 4) continue;
			out.add(ip.map((b, i) => (b | (~mask[i]! & 0xff)) & 0xff).join("."));
		}
	}
	return [...out];
};
