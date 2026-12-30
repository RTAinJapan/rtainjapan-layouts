import {Tweets, Run, Studio, TweetsTemp} from "./replicants";

export type MessageMap = {
	showTweet: {
		data: TweetsTemp[number];
	};
	showFanArtTweet: {
		data: TweetsTemp[number];
	};
	startTweetQueue: {};
	stopTweetQueue: {};
	"twitter:logout": {};
	"twitter:startLogin": {
		result: string;
		error: Error;
	};
	"twitter:loginSuccess": {
		data: {oauthToken: string | null; oauthVerifier: string | null};
	};
	"spotify:authenticated": {data: {code: string | null}};
	"spotify:login": {result: string};
	discardTweet: {data: string};
	selectTweet: {data: string};
	// 走者は、順番ではなく pk で指定する
	completeRunner: {data: {runnerPk: number; forfeit: boolean}};
	resumeRunner: {data: number};
	editTime: {data: {runnerPk: number | "master"; newTime: string}};
	startTimer: {data?: false};
	stopTimer: {};
	resetTimer: {};
	// スタジオのゲーム画面
	// source: 配信の現在 / 次のゲーム (編集した内容も含む)、またはスケジュールの RTA の pk
	"studio:loadRun": {
		data: {studio: string; source: "current" | "next" | number};
		error: string;
	};
	"studio:refreshRun": {data: {studio: string}; error: string};
	"studio:modifyRun": {data: {studio: string; run: Run}; error: string};
	"studio:setLayout": {
		data: {studio: string; layout: string};
		error: string;
	};
	"studio:setAudio": {
		data: {studio: string; audio: Studio["audio"]};
		error: string;
	};
	"studio:applyAudioPreset": {data: {studio: string}; error: string};
	// 配信全体の現在 / 次の RTA (current-run / next-run)
	setCurrentRunByIndex: {data: number};
	nextRun: {};
	previousRun: {};
	modifyRun: {data: Run; error: string};
	refreshRun: {data: "current" | "next"};
	toggleCheckbox: {data: {runPk: number; checkPk: string; checked: boolean}};
	resetChecklist: {};
	"obs:connect": {};
	"obs:disconnect": {};
	"obs:update": {};
	"obs:enableCrop": {};
	"obs:disableCrop": {};
	"obs:addCropInput": {data: string};
	"obs:removeCropInput": {data: string};
	"obs:setRemoteSource": {data: {input: string; index: number}};
	donation: {data: {amount: number; total: number}};
	toggleCameraName: {};
	startEndCredit: {};
	"video:init": {data: string | null};
	"video:play": {};
	"video:pause": {};
	"video:reset": {};
	"video:stop": {};
	"scene:switch": {
		data:
			| "setup"
			| "deckA"
			| "deckB"
			| "video"
			| "cameraA"
			| "cameraB"
			| "credit"
			| "last";
	};
	"donation:push": {
		data: {
			pk: number;
			name: string | null;
			comment: string;
			amount: number;
		};
	};
};
