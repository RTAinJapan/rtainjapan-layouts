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
	"studio:loadRun": {data: {studio: string; runPk: number}; error: string};
	"studio:setLayout": {
		data: {studio: string; layout: string};
		error: string;
	};
	"studio:setAudio": {
		data: {studio: string; audio: Studio["audio"]};
		error: string;
	};
	"studio:applyAudioPreset": {data: {studio: string}; error: string};
	// ゲームの情報の編集。discardRunEdit は、編集した内容を捨てて schedule の内容に戻す
	editRun: {data: Run; error: string};
	discardRunEdit: {data: number; error: string};
	// 配信全体の現在のゲーム
	setCurrentRun: {data: number};
	nextRun: {};
	previousRun: {};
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
