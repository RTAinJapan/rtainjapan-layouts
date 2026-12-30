import {Checklist} from "./generated/checklist";
import {ChecklistProgress} from "./generated/checklist-progress";
import {RunEdits} from "./generated/run-edits";
import {Schedule} from "./generated/schedule";
import {Tweets} from "./generated/tweets";
import {TweetsTemp} from "./generated/tweets-temp";
import {TweetsTempImages} from "./generated/tweets-temp-images";
import {Timer} from "./generated/timer";
import {Studio} from "./generated/studio";
import {Spotify} from "./generated/spotify";
import {Spreadsheet} from "./generated/spreadsheet";
import {Obs} from "./generated/obs";
import {ObsCropInputs} from "./generated/obs-crop-inputs";
import {ObsRemoteInputs} from "./generated/obs-remote-inputs";
import {ObsStatus} from "./generated/obs-status";
import {ObsCurrentScene} from "./generated/obs-current-scene";
import {Countdown} from "./generated/countdown";
import {CameraName} from "./generated/camera-name";
import {CameraState} from "./generated/camera-state";
import {BidWar} from "./generated/bid-war";
import {BidChallenge} from "./generated/bid-challenge";

import type {AccessToken} from "@twurple/auth";
import {Runners} from "./generated/runners";
import {Donations} from "./generated/donations";
import {DonationQueue} from "./generated/donation-queue";
import {VideoControl} from "./generated/video-control";
import {Announcements} from "./generated/announcements";
import {PlayingMusic} from "./generated/playing-music";
import {CurrentEvent} from "./generated/current-event";
import {AudioActive} from "./generated/audio-active";
import {AudioChannelNames} from "./generated/audio-channel-names";
import {AudioConfig} from "./generated/audio-config";
import {AudioStatus} from "./generated/audio-status";
import {Progress} from "./generated/progress";
import {SetupCounter} from "./generated/setup-counter";
import {SceneSwitch} from "./generated/scene-switch";
import {ObsTransitionDurations} from "./generated/obs-transition-durations";
import {TrackerWebsocketStatus} from "./generated/tracker-websocket-status";

type Run = Schedule[number];
type RunnerResult = Timer["results"][string];
type Runner = Run["runners"][number];
type Commentator = NonNullable<Run["commentators"][number]>;

type Tweet = Tweets[number];
type Donation = Donations[number];

type Assets = {
	base: string;
	category: string;
	ext: string;
	name: string;
	namespace: string;
	sum: string;
	url: string;
};

type ReplicantMap = {
	checklist: Checklist;
	"checklist-progress": ChecklistProgress;
	"run-edits": RunEdits;
	schedule: Schedule;
	spotify: Spotify;
	spreadsheet: Spreadsheet;
	timer: Timer;
	[studio: `studio:${string}`]: Studio;
	tweets: Tweets;
	"tweets-temp": TweetsTemp;
	"tweets-temp-images": TweetsTempImages;
	"tweet-queue-playing": boolean;
	"obs-status": ObsStatus;
	"obs-current-scene": ObsCurrentScene;
	obs: Obs;
	"obs-crop-inputs": ObsCropInputs;
	"obs-remote-inputs": ObsRemoteInputs;
	"assets:sponsor-horizontal": Assets[];
	"assets:sponsor-vertical": Assets[];
	"assets:sponsor-setup": Assets[];
	"assets:charity-logo": Assets[];
	"donation-total": number;
	countdown: Countdown;
	"camera-name": CameraName;
	"camera-state": CameraState;
	"bid-war": BidWar;
	twitchOauth: AccessToken;
	"flash-warning": boolean;
	runners: Runners;
	donations: Donations;
	"donation-queue": DonationQueue;
	"bid-challenge": BidChallenge;
	"video-control": VideoControl;
	"assets:interval-video": Assets[];
	announcements: Announcements;
	"playing-music": PlayingMusic;
	"current-event": CurrentEvent;
	"audio-active": AudioActive;
	"audio-channel-names": AudioChannelNames;
	"audio-config": AudioConfig;
	"audio-status": AudioStatus;
	progress: Progress;
	"setup-counter": SetupCounter;
	"scene-switch": SceneSwitch;
	"obs-transition-durations": ObsTransitionDurations;
	"tracker-websocket-status": TrackerWebsocketStatus;
	"assets:setup-background-video": Assets[];
};

export type {
	ReplicantMap,
	Checklist,
	AudioConfig,
	RunEdits,
	Schedule,
	Tweets,
	TweetsTemp,
	Timer,
	RunnerResult,
	Studio,
	Spotify,
	Spreadsheet,
	Run,
	Runner,
	Commentator,
	Tweet,
	Obs,
	ObsCurrentScene,
	ObsCropInputs,
	ObsRemoteInputs,
	Countdown,
	CameraName,
	CameraState,
	BidWar,
	Donations,
	Donation,
	DonationQueue,
	BidChallenge,
	Announcements,
	PlayingMusic,
};
