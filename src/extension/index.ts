import {checklist} from "./checklist";
import {runs as setupRuns} from "./runs";
import {schedule} from "./schedule";
import {declareStudios, studio} from "./studio";
import {timekeeping} from "./timekeeping";
import {NodeCG} from "./nodecg";
import {twitch} from "./twitch";
import {setupObs} from "./obs";
import {setupTweetQueue} from "./tweet-queue";
import {fanArtApi} from "./fan-art-api";
import {tracker} from "./tracker";
import {music} from "./music";
import {wing} from "./wing";
import {sceneSwitch} from "./scene-switch";
import {wingNames} from "./wing-names";

export default (nodecg: NodeCG) => {
	const studios = declareStudios(nodecg);
	const runs = setupRuns(nodecg);
	studio(nodecg, studios, runs);
	checklist(nodecg);
	schedule(nodecg, runs);
	music(nodecg);
	timekeeping(nodecg, runs);
	twitch(nodecg);
	const obs = setupObs(nodecg);
	setupTweetQueue(nodecg);
	fanArtApi(nodecg);
	tracker(nodecg);
	wing(nodecg, studios);
	wingNames(nodecg);
	sceneSwitch(nodecg, obs);

	const cameraStateRep = nodecg.Replicant("camera-state");
	if (cameraStateRep.value !== "hidden") {
		cameraStateRep.value = "hidden";
	}
	nodecg.listenFor("toggleCameraName", () => {
		if (cameraStateRep.value === "hidden") {
			cameraStateRep.value = "small";
		} else {
			cameraStateRep.value = "hidden";
		}
	});
};
