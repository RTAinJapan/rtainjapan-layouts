import {klona as clone} from "klona/json";
import {NodeCG} from "./nodecg";
import {v4 as uuid} from "uuid";

export const checklist = (nodecg: NodeCG) => {
	const log = new nodecg.Logger("checklist");
	const checklistRep = nodecg.Replicant("checklist");
	const progressRep = nodecg.Replicant("checklist-progress");
	const checklist = nodecg.bundleConfig.checklist;

	if (!checklist) {
		log.warn("checklist is not configured in the bundle config");
		return;
	}

	const configChecklistNames = [...new Set(checklist)];

	const currentChecklist = checklistRep.value ? clone(checklistRep.value) : [];

	checklistRep.value = configChecklistNames.map((name) => {
		const existsCurrent = currentChecklist.find((c) => c.name === name);

		return (
			existsCurrent ?? {
				pk: uuid(),
				name,
			}
		);
	});

	const toggleCheckbox = ({
		runPk,
		checkPk,
		checked,
	}: {
		runPk: number;
		checkPk: string;
		checked: boolean;
	}) => {
		const progress = clone(progressRep.value ?? {});
		const others = (progress[runPk] ?? []).filter((pk) => pk !== checkPk);
		progressRep.value = {
			...progress,
			[runPk]: checked ? [...others, checkPk] : others,
		};
	};

	nodecg.listenFor("toggleCheckbox", toggleCheckbox);
};
