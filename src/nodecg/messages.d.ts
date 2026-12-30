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
	// スタジオのタイマー。studio は config の studios の id
	completeRunner: {data: {studio: string; index: number; forfeit: boolean}};
	resumeRunner: {data: {studio: string; index: number}};
	editTime: {
		data: {studio: string; index: number | "master"; newTime: string};
	};
	startTimer: {data: {studio: string}};
	stopTimer: {data: {studio: string}};
	resetTimer: {data: {studio: string}};
	// スタジオのゲーム画面
	// source: 待機画面の現在 / 次のゲーム (編集した内容も含む)、またはスケジュールの RTA の pk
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
	// 待機画面に出す RTA (current-run / next-run)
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
