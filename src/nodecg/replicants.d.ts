import {Checklist} from "./generated/checklist";
import {CurrentRun} from "./generated/current-run";
import {NextRun} from "./generated/next-run";
import {Schedule} from "./generated/schedule";
import {Tweets} from "./generated/tweets";
import {TweetsTemp} from "./generated/tweets-temp";
import {TweetsTempImages} from "./generated/tweets-temp-images";
import {Timer} from "./generated/timer";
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
import {AudioAssignment} from "./generated/audio-assignment";
import {AudioChannelNames} from "./generated/audio-channel-names";
import {AudioConfig} from "./generated/audio-config";
import {AudioStatus} from "./generated/audio-status";
import {PersonalMix} from "./generated/personal-mix";
import {Ending} from "./generated/ending";
import {SetupCounter} from "./generated/setup-counter";
import {SceneSwitch} from "./generated/scene-switch";
import {ObsTransitionDurations} from "./generated/obs-transition-durations";
import {TrackerWebsocketStatus} from "./generated/tracker-websocket-status";

type Run = NonNullable<CurrentRun>;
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
	"current-run": CurrentRun;
	"next-run": NextRun;
	schedule: Schedule;
	spotify: Spotify;
	spreadsheet: Spreadsheet;
	timer: Timer;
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
	"audio-assignment": AudioAssignment;
	"audio-channel-names": AudioChannelNames;
	"audio-config": AudioConfig;
	"audio-status": AudioStatus;
	"personal-mix": PersonalMix;
	ending: Ending;
	"setup-counter": SetupCounter;
	"scene-switch": SceneSwitch;
	"obs-transition-durations": ObsTransitionDurations;
	"tracker-websocket-status": TrackerWebsocketStatus;
	"assets:setup-background-video": Assets[];
};

export type {
	ReplicantMap,
	Checklist,
	CurrentRun,
	NextRun,
	Schedule,
	Tweets,
	TweetsTemp,
	Timer,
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
