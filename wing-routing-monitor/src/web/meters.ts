import {useEffect, useRef} from "react";
import type {MeterFrame, MeterValues} from "../shared/types";

/**
 * メーターは ~30Hz で届くので React の state には載せず、
 * ここで保持して requestAnimationFrame で DOM を直接書き換える。
 * 表示値は「上がるのは即時・下がるのはゆっくり (DECAY dB/s)」のバリスティクスを掛ける。
 */

const FLOOR = -128;
const DECAY_DB_PER_SEC = 30;
const STALE_MS = 1500;

const target = new Map<string, MeterValues>();
const display = new Map<string, MeterValues>();
let lastFrameAt = 0;

export const pushMeterFrame = (frame: MeterFrame) => {
	lastFrameAt = performance.now();
	for (const [k, v] of Object.entries(frame)) target.set(k, v);
};

/** 表示用 (減衰済み) のメーター値。受信が途絶えていれば undefined */
export const getMeter = (key: string): MeterValues | undefined =>
	metersAlive() ? display.get(key) : undefined;

export const metersAlive = () => performance.now() - lastFrameAt < STALE_MS;

type Painter = () => void;
const painters = new Set<Painter>();
let rafId = 0;
let lastTick = 0;

const tick = (now: number) => {
	const dt = lastTick ? Math.min(0.1, (now - lastTick) / 1000) : 0;
	lastTick = now;
	const fall = DECAY_DB_PER_SEC * dt;
	for (const [k, t] of target) {
		const cur = display.get(k) ?? ([FLOOR, FLOOR, FLOOR, FLOOR] as MeterValues);
		const next = cur.map((c, i) => {
			const v = t[i] ?? FLOOR;
			return v >= c ? v : Math.max(v, c - fall);
		}) as MeterValues;
		display.set(k, next);
	}
	for (const p of painters) p();
	rafId = requestAnimationFrame(tick);
};

/**
 * 毎フレーム呼ばれる描画関数を登録する。fn は最新の props を参照できるよう ref 経由で呼ぶ。
 */
export const usePainter = (fn: Painter) => {
	const ref = useRef(fn);
	ref.current = fn;
	useEffect(() => {
		const p = () => ref.current();
		painters.add(p);
		if (!rafId) rafId = requestAnimationFrame(tick);
		return () => {
			painters.delete(p);
		};
	}, []);
};

/** dBFS → 0..1 (メーター表示用、-60dB〜0dB を線形に) */
export const meterPos = (db: number | null | undefined): number => {
	if (db === null || db === undefined || db <= -60) return 0;
	if (db >= 0) return 1;
	return (db + 60) / 60;
};

export const meterColor = (db: number): string =>
	db >= -3
		? "var(--meter-hot)"
		: db >= -12
		? "var(--meter-warm)"
		: "var(--meter-ok)";
