import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import {type FC, useState} from "react";
import {
	initLevelsOf,
	planPersonalMixInit,
} from "../../../../extension/lib/personal-mix-init";
import type {Run} from "../../../../nodecg/replicants";
import {useReplicant} from "../../../use-replicant";

type Progress =
	| {state: "confirm"}
	| {state: "running"}
	| {state: "done"; error: string | null};

/**
 * 席のヘッドセットに送る音 (graphics/personal-mix.html のフェーダー) を規定の状態に戻す。
 * 席の人が合わせた音量を上書きするので、対象を見せて確認してから実行する。
 */
export const PersonalMixInitButton: FC<{
	which: "current" | "next";
	// 保存済みのゲーム
	run: Run;
	// 走者・解説の名前か並びに、「更新」していない変更があるか
	unsaved: boolean;
}> = ({which, run, unsaved}) => {
	const config = useReplicant("audio-config");
	const assignment = useReplicant("audio-assignment");
	const names = useReplicant("audio-channel-names");
	const connected = useReplicant("audio-status")?.connected ?? false;
	const [open, setOpen] = useState(false);
	const [progress, setProgress] = useState<Progress>({state: "confirm"});

	const slot = assignment?.[which];
	const deck = slot?.deck ?? null;
	const plan = planPersonalMixInit({config, slot, run, names: names ?? {}});
	const levels = initLevelsOf(config);

	const execute = async () => {
		if (!deck) return;
		setProgress({state: "running"});
		let error: string | null;
		try {
			error = await nodecg.sendMessage("personalMix:init", {
				which,
				runPk: run.pk,
				deck,
			});
		} catch {
			error = "初期化を実行できませんでした";
		}
		setProgress({state: "done", error});
	};
	const close = () => setOpen(false);

	return (
		<>
			<Button
				size='small'
				variant='outlined'
				disabled={!deck}
				title={deck ? undefined : "先に卓を選んでください"}
				onClick={() => {
					setProgress({state: "confirm"});
					setOpen(true);
				}}
			>
				フェーダー初期化
			</Button>
			<Dialog
				open={open}
				onClose={progress.state === "running" ? undefined : close}
				maxWidth='sm'
				fullWidth
			>
				<DialogTitle>
					{deck}卓のヘッドセットの音量を初期化しますか？
				</DialogTitle>
				<DialogContent
					sx={{display: "grid", gap: 1.5, fontSize: 14, lineHeight: 1.6}}
				>
					{progress.state === "done" ? (
						<Alert severity={progress.error ? "error" : "success"}>
							{progress.error ?? "初期化しました"}
						</Alert>
					) : (
						<>
							<div>
								「{run.title}
								」の席のタブレットのフェーダーを、規定の音量に戻します。席の人が変えた音量は元に戻せません。配信の音量は変わりません。
							</div>
							{which === "next" && assignment?.current?.deck === deck && (
								<Alert severity='warning'>
									現在のゲームも{deck}
									卓です。いま座っている人のヘッドセットの音が変わります
								</Alert>
							)}
							{unsaved && (
								<Alert severity='warning'>
									走者・解説の変更が保存されていません。先に「更新」してください
								</Alert>
							)}
							{!connected && (
								<Alert severity='error'>WINGとつながっていません</Alert>
							)}
							{plan.listeners.length > 0 && (
								<div>
									<strong>初期化する席</strong>
									<ul style={{margin: 0, paddingLeft: 20}}>
										{plan.listeners.map((l) => (
											<li key={l.label}>
												{l.label}（ヘッドセット{l.headset}・ゲーム音:{" "}
												{l.gameOf ?? "割り当てなし"}）
											</li>
										))}
									</ul>
									<div style={{opacity: 0.7}}>
										自分の声 {levels.selfDb} dB / ほかの人の声 {levels.othersDb}{" "}
										dB / ゲーム音 {levels.gameDb} dB
										{(config?.crowdStrips?.length ?? 0) > 0 && (
											<> / 会場の拍手 {levels.crowdDb} dB</>
										)}
									</div>
								</div>
							)}
							{plan.skipped.length > 0 && (
								<div>
									<strong>初期化しない席</strong>
									<ul style={{margin: 0, paddingLeft: 20}}>
										{plan.skipped.map((s) => (
											<li key={s.label}>
												{s.label}: {s.reason}
											</li>
										))}
									</ul>
								</div>
							)}
						</>
					)}
				</DialogContent>
				<DialogActions>
					{progress.state === "done" ? (
						<Button onClick={close}>閉じる</Button>
					) : (
						<>
							<Button
								variant='text'
								disabled={progress.state === "running"}
								onClick={close}
							>
								キャンセル
							</Button>
							<Button
								disabled={
									progress.state === "running" ||
									!connected ||
									unsaved ||
									plan.listeners.length === 0
								}
								onClick={() => void execute()}
							>
								{progress.state === "running" ? "初期化しています…" : "OK"}
							</Button>
						</>
					)}
				</DialogActions>
			</Dialog>
		</>
	);
};
