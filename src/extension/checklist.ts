import {klona as clone} from "klona/json";
import {NodeCG} from "./nodecg";
import type {Studios} from "./studio";
import {v4 as uuid} from "uuid";
import {Run} from "../nodecg/generated/schedule";

export const checklist = (nodecg: NodeCG, studios: Studios) => {
	const log = new nodecg.Logger("checklist");
	const checklistRep = nodecg.Replicant("checklist");
	const scheduleRep = nodecg.Replicant("schedule");
	const currentRunRep = nodecg.Replicant("current-run");
	const nextRunRep = nodecg.Replicant("next-run");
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

	const complete = (run: Run, checklistPk: string) => {
		run.completedChecklist = [...run.completedChecklist, checklistPk];
	};

	const uncomplete = (run: Run, checklistPk: string) => {
		run.completedChecklist = run.completedChecklist.filter(
			(pk) => pk !== checklistPk,
		);
	};

	const toggleCheckbox = (payload: {
		runPk: number;
		checkPk: string;
		checked: boolean;
	}) => {
		if (!checklistRep.value || !scheduleRep.value) {
			return;
		}

		const scheduleRun = scheduleRep.value.find(
			(run) => run.pk === payload.runPk,
		);

		const apply = payload.checked ? complete : uncomplete;
		const copies = [
			scheduleRun,
			currentRunRep.value,
			nextRunRep.value,
			...studios.map(({rep}) => rep.value?.run),
		];
		for (const run of copies) {
			if (run?.pk === payload.runPk) {
				apply(run, payload.checkPk);
			}
		}
	};

	nodecg.listenFor("toggleCheckbox", toggleCheckbox);
};
