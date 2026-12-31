import {Tweets, Run, TweetsTemp} from "./replicants";
import type {Seat} from "../extension/lib/personal-mix";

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
	completeRunner: {data: {index: number; forfeit: boolean}};
	resumeRunner: {data: number};
	editTime: {data: {index: number | "master"; newTime: string}};
	startTimer: {data?: false};
	stopTimer: {};
	resetTimer: {};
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
	// 席のヘッドホンに送る音を変える。db と on は変えるものだけを付ける
	"personalMix:set": {
		data: {seat: Seat; strip: string; db?: number; on?: boolean};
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
