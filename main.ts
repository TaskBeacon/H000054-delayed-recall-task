import { StimBank, SubInfo, TaskSettings, TrialBuilder, mountTaskApp, next_trial_id, parsePsyflowConfig, reset_trial_counter, set_trial_context, type CompiledTrial } from "psyflow-web";

import { runTrial } from "./src/run_trial";
import { buildSequencePlan, summarizeRows } from "./src/utils";

const TASK_ID = "H000054-delayed-recall-task";
const TASK_NAME = "Delayed Recall Task";
const TASK_DESCRIPTION = "Browser companion for the canonical T000054 Delayed Recall Task.";
type TaskSettingsView = TaskSettings & Record<string, unknown>;

async function loadConfig() {
  const response = await fetch(new URL("./config/config.yaml", import.meta.url));
  if (!response.ok) throw new Error(`Failed to load config: ${response.status} ${response.statusText}`);
  return parsePsyflowConfig(await response.text(), import.meta.url);
}

function waitTrial(stimBank: StimBank, id: string, stimName: string, vars: Record<string, unknown> = {}): CompiledTrial {
  const trial = new TrialBuilder({ trial_id: id, block_id: id, trial_index: -1, condition: id });
  const unit = trial.unit(stimName).addStim(Object.keys(vars).length ? stimBank.get_and_format(stimName, vars) : stimBank.get(stimName));
  set_trial_context(unit, { trial_id: trial.trial_id, phase: id, deadline_s: null, valid_keys: ["space"], block_id: id, condition_id: id, task_factors: { phase: id }, stim_id: stimName });
  unit.waitAndContinue({ keys: ["space"] });
  return trial.build();
}

function goodbye(stimBank: StimBank): CompiledTrial {
  const trial = new TrialBuilder({ trial_id: "good_bye", block_id: "good_bye", trial_index: 9999, condition: "good_bye" });
  const unit = trial.unit("good_bye").addStim((_, runtime) => stimBank.get_and_format("good_bye_text", summarizeRows(runtime.getReducedRows())));
  set_trial_context(unit, { trial_id: trial.trial_id, phase: "good_bye", deadline_s: null, valid_keys: ["space"], block_id: "good_bye", condition_id: "good_bye", task_factors: { phase: "good_bye" }, stim_id: "good_bye_text" });
  unit.waitAndContinue({ keys: ["space"] });
  return trial.build();
}

function buildTrials(settings: TaskSettingsView, stimBank: StimBank): CompiledTrial[] {
  reset_trial_counter();
  const conditions = Array.isArray(settings.conditions) ? settings.conditions.map(String) : ["practice_sequence", "test_sequence_01", "test_sequence_02", "test_sequence_03"];
  const trials: CompiledTrial[] = [waitTrial(stimBank, "instruction", "instruction_text")];
  conditions.forEach((condition, idx) => {
    const plan = buildSequencePlan(settings, condition, idx);
    const trial = new TrialBuilder({ trial_id: next_trial_id(), block_id: `block_${idx}`, trial_index: 0, condition });
    runTrial(trial, plan, { settings, stimBank });
    trials.push(trial.build());
  });
  trials.push(goodbye(stimBank));
  return trials;
}

export async function main(root: HTMLElement): Promise<unknown> {
  const parsed = await loadConfig();
  const settings = TaskSettings.from_dict(parsed.task_config) as TaskSettingsView;
  settings.triggers = parsed.trigger_config;
  const subInfo = new SubInfo(parsed.subform_config);
  const stimBank = new StimBank(parsed.stim_config);
  return mountTaskApp({ root, task_id: TASK_ID, task_name: TASK_NAME, task_description: TASK_DESCRIPTION, settings, subInfo, stimBank, buildTrials: () => buildTrials(settings, stimBank) });
}

export default main;
