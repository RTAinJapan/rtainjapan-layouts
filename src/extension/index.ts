import {checklist} from "./checklist";
import schedule from "./schedule";
import {timekeeping} from "./timekeeping";
import {NodeCG} from "./nodecg";
import {twitch} from "./twitch";
import {setupObs} from "./obs";
import {setupTweetQueue} from "./tweet-queue";
import {tracker} from "./tracker";
import {music} from "./music";
import {wing} from "./wing";
import {sceneSwitch} from "./scene-switch";
import {wingNames} from "./wing-names";
import {deckOnAir} from "./deck-on-air";

export default (nodecg: NodeCG) => {
	checklist(nodecg);
	schedule(nodecg);
	music(nodecg);
	timekeeping(nodecg);
	twitch(nodecg);
	const obs = setupObs(nodecg);
	setupTweetQueue(nodecg);
	tracker(nodecg);
	wing(nodecg);
	wingNames(nodecg);
	deckOnAir(nodecg);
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
