import { TrialBuilder, set_trial_context, type StimBank, type TaskSettings } from "psyflow-web";

import { formatMs, formatPct, type EncodingItem, type MemoryPair, type SequencePlan, type SourceProbe } from "./utils";

type DrSettings = TaskSettings & Record<string, unknown>;

function numberSetting(settings: DrSettings, key: string, fallback: number): number {
  const parsed = Number(settings[key]);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function captureUnit(trial: TrialBuilder, label: string, stims: any[], keys: string[], correctKey: string, duration: number, meta: Record<string, unknown>) {
  const unit = trial.unit(label).addStim(...stims);
  set_trial_context(unit, { trial_id: trial.trial_id, phase: label, deadline_s: duration, valid_keys: keys, block_id: trial.block_id, condition_id: String(meta.condition_id ?? trial.condition), task_factors: meta, stim_id: label });
  unit.captureResponse({ keys, correct_keys: [correctKey], duration, terminate_on_response: false });
  return unit;
}

function finalizeCapture(helpers: any, snapshot: any, unitLabel: string, prefix: string) {
  const state = snapshot.units[unitLabel] ?? {};
  const response = String(state.response ?? "").toLowerCase();
  helpers.setTrialState(`${prefix}_response`, response);
  helpers.setTrialState(`${prefix}_rt`, typeof state.rt === "number" ? state.rt : null);
  helpers.setTrialState(`${prefix}_correct`, state.hit === true);
}

function responseRecord(snapshot: any, unitLabel: string): { responded: boolean; response_key: string; response_rt: number | null; response_correct: boolean; timed_out: boolean } {
  const state = snapshot.units[unitLabel] ?? {};
  const response = String(state.response ?? "").toLowerCase();
  const responseRt = typeof state.rt === "number" && Number.isFinite(state.rt) ? state.rt : null;
  return {
    responded: response.length > 0,
    response_key: response,
    response_rt: responseRt,
    response_correct: state.hit === true,
    timed_out: response.length === 0
  };
}

function meanBool(records: Array<Record<string, unknown>>, key: string): number {
  return records.length > 0 ? records.filter((record) => record[key] === true).length / records.length : 0;
}

function meanNumber(values: Array<number | null>): number | null {
  const finite = values.filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  return finite.length > 0 ? finite.reduce((sum, value) => sum + value, 0) / finite.length : null;
}

function sequenceDuration(snapshot: any): number | null {
  const times = Object.values(snapshot.units ?? {}).flatMap((unit: any) => [
    typeof unit?.onset_time_global === "number" ? unit.onset_time_global : null,
    typeof unit?.close_time_global === "number" ? unit.close_time_global : null
  ]).filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  return times.length > 1 ? Math.max(...times) - Math.min(...times) : null;
}

function computeSequenceMetrics(snapshot: any, plan: SequencePlan): Record<string, unknown> {
  const encodingRecords = plan.encoding_items.map((item) => ({
    ...responseRecord(snapshot, `encoding_item_${item.item_index}`),
    stage: "encoding_item",
    probe_type: "encoding",
    item_index: item.item_index,
    object_label: item.object_label,
    object_context: item.object_context,
    correct_key: item.correct_key
  }));
  const distractorRecords = plan.distractor_items.map((arrow) => ({
    ...responseRecord(snapshot, `distractor_${arrow.trial_index}`),
    stage: "distractor_task",
    probe_type: "distractor",
    trial_index: arrow.trial_index,
    arrow_symbol: arrow.arrow_symbol,
    correct_key: arrow.correct_key
  }));
  const orderRecords = plan.memory_pairs.map((pair) => ({
    ...responseRecord(snapshot, `order_${pair.pair_index}`),
    stage: "temporal_order_probe",
    probe_type: "order",
    pair_index: pair.pair_index,
    pair_type: pair.pair_type,
    lag: pair.lag,
    correct_key: pair.correct_key
  }));
  const distanceRecords = plan.memory_pairs.map((pair) => {
    const record = responseRecord(snapshot, `distance_${pair.pair_index}`);
    return {
      ...record,
      stage: "temporal_distance_probe",
      probe_type: "distance",
      pair_index: pair.pair_index,
      pair_type: pair.pair_type,
      lag: pair.lag,
      distance_bucket: pair.distance_bucket,
      distance_bucket_match: record.response_correct
    };
  });
  const sourceRecords = plan.source_pairs.map((source) => ({
    ...responseRecord(snapshot, `source_${source.item_index}`),
    stage: "source_memory_probe",
    probe_type: "source",
    item_index: source.item_index,
    object_label: source.object_label,
    tone_ear: source.tone_ear,
    correct_key: source.correct_key
  }));
  const allRecords = [...encodingRecords, ...distractorRecords, ...orderRecords, ...distanceRecords, ...sourceRecords];
  const sameOrderRecords = orderRecords.filter((record) => record.pair_type === "same_context");
  const boundaryOrderRecords = orderRecords.filter((record) => record.pair_type === "boundary_spanning");
  const meanRtS = meanNumber(allRecords.map((record) => record.response_rt));

  return {
    encoding_records: encodingRecords,
    distractor_records: distractorRecords,
    order_records: orderRecords,
    distance_records: distanceRecords,
    source_records: sourceRecords,
    encoding_accuracy: meanBool(encodingRecords, "response_correct"),
    distractor_accuracy: meanBool(distractorRecords, "response_correct"),
    order_accuracy: meanBool(orderRecords, "response_correct"),
    same_order_accuracy: meanBool(sameOrderRecords, "response_correct"),
    boundary_order_accuracy: meanBool(boundaryOrderRecords, "response_correct"),
    distance_bucket_match_rate: meanBool(distanceRecords, "distance_bucket_match"),
    source_accuracy: meanBool(sourceRecords, "response_correct"),
    mean_rt_s: meanRtS,
    mean_rt_ms: meanRtS == null ? null : meanRtS * 1000,
    total_timeouts: allRecords.filter((record) => record.timed_out).length,
    sequence_duration_s: sequenceDuration(snapshot)
  };
}

export function runTrial(trial: TrialBuilder, plan: SequencePlan, options: { settings: DrSettings; stimBank: StimBank }): TrialBuilder {
  const settings = options.settings;
  const stimBank = options.stimBank;
  const encodingKeys = Array.isArray(settings.encoding_keys) ? settings.encoding_keys.map(String) : ["f", "j"];
  const distractorKeys = Array.isArray(settings.distractor_keys) ? settings.distractor_keys.map(String) : ["left", "right"];
  const distanceKeys = Array.isArray(settings.distance_keys) ? settings.distance_keys.map(String) : ["1", "2", "3", "4"];
  const sourceKeys = Array.isArray(settings.source_keys) ? settings.source_keys.map(String) : encodingKeys;
  const itemDuration = numberSetting(settings, "item_duration_s", 2.5);
  const toneOffset = numberSetting(settings, "context_tone_offset_s", 1.5);
  const toneDuration = numberSetting(settings, "context_tone_duration_s", 1.0);
  const postTone = Math.max(0, numberSetting(settings, "post_tone_duration_s", 0.5));
  const distractorDuration = numberSetting(settings, "distractor_trial_duration_s", 1.5);
  const orderDuration = numberSetting(settings, "order_response_window_s", 3.5);
  const distanceDuration = numberSetting(settings, "distance_response_window_s", 3.5);
  const sourceDuration = numberSetting(settings, "source_response_window_s", 3.5);
  const fixationDuration = numberSetting(settings, "fixation_duration_s", 0.5);

  trial.setTrialState("condition_id", plan.condition_id);
  trial.setTrialState("sequence_role", plan.sequence_role);
  trial.setTrialState("sequence_index", plan.sequence_index);
  trial.setTrialState("is_practice", plan.is_practice);

  const fixation = trial.unit("sequence_fixation").addStim(stimBank.get("fixation"));
  set_trial_context(fixation, { trial_id: trial.trial_id, phase: "sequence_fixation", deadline_s: fixationDuration, valid_keys: [], block_id: trial.block_id, condition_id: plan.condition_id, task_factors: { stage: "sequence_fixation", sequence_index: plan.sequence_index }, stim_id: "fixation" });
  fixation.show({ duration: fixationDuration });

  for (const item of plan.encoding_items as EncodingItem[]) {
    captureUnit(trial, `encoding_item_${item.item_index}`, [stimBank.get("object_card_frame"), stimBank.get_and_format("object_card_text", { object_label: item.object_label }), stimBank.get("encoding_prompt_text")], encodingKeys, item.correct_key, itemDuration, { condition_id: plan.condition_id, probe_type: "encoding", item_index: item.item_index, object_label: item.object_label, object_context: item.object_context, correct_key: item.correct_key });
    const pre = trial.unit(`encoding_isi_pre_tone_${item.item_index}`).addStim(stimBank.get("blank_screen"));
    set_trial_context(pre, { trial_id: trial.trial_id, phase: "encoding_isi_pre_tone", deadline_s: toneOffset, valid_keys: [], block_id: trial.block_id, condition_id: plan.condition_id, task_factors: { stage: "encoding_isi_pre_tone", item_index: item.item_index }, stim_id: "blank_screen" });
    pre.show({ duration: toneOffset });
    const tone = trial.unit(`context_tone_${item.item_index}`).addStim(stimBank.get("blank_screen"), stimBank.get(item.tone_asset_id));
    set_trial_context(tone, { trial_id: trial.trial_id, phase: "context_tone", deadline_s: toneDuration, valid_keys: [], block_id: trial.block_id, condition_id: plan.condition_id, task_factors: { stage: "context_tone", item_index: item.item_index, tone_ear: item.tone_ear, tone_asset_id: item.tone_asset_id }, stim_id: item.tone_asset_id });
    tone.show({ duration: toneDuration });
    const post = trial.unit(`encoding_isi_post_tone_${item.item_index}`).addStim(stimBank.get("blank_screen"));
    set_trial_context(post, { trial_id: trial.trial_id, phase: "encoding_isi_post_tone", deadline_s: postTone, valid_keys: [], block_id: trial.block_id, condition_id: plan.condition_id, task_factors: { stage: "encoding_isi_post_tone", item_index: item.item_index }, stim_id: "blank_screen" });
    post.show({ duration: postTone });
  }

  for (const arrow of plan.distractor_items) {
    captureUnit(trial, `distractor_${arrow.trial_index}`, [stimBank.get_and_format("distractor_arrow_text", { arrow_symbol: arrow.arrow_symbol }), stimBank.get("distractor_prompt_text")], distractorKeys, arrow.correct_key, distractorDuration, { condition_id: plan.condition_id, probe_type: "distractor", arrow_symbol: arrow.arrow_symbol, correct_key: arrow.correct_key });
  }

  for (const pair of plan.memory_pairs as MemoryPair[]) {
    captureUnit(trial, `order_${pair.pair_index}`, [stimBank.get("pair_card_frame_left"), stimBank.get_and_format("pair_card_text_left", { object_label: pair.left_label }), stimBank.get("pair_card_frame_right"), stimBank.get_and_format("pair_card_text_right", { object_label: pair.right_label }), stimBank.get("order_prompt_text")], encodingKeys, pair.correct_key, orderDuration, { condition_id: plan.condition_id, probe_type: "order", pair_type: pair.pair_type, lag: pair.lag, correct_key: pair.correct_key });
    captureUnit(trial, `distance_${pair.pair_index}`, [stimBank.get("pair_card_frame_left"), stimBank.get_and_format("pair_card_text_left", { object_label: pair.left_label }), stimBank.get("pair_card_frame_right"), stimBank.get_and_format("pair_card_text_right", { object_label: pair.right_label }), stimBank.get("distance_prompt_text"), stimBank.get("distance_option_1"), stimBank.get("distance_option_2"), stimBank.get("distance_option_3"), stimBank.get("distance_option_4")], distanceKeys, pair.distance_bucket, distanceDuration, { condition_id: plan.condition_id, probe_type: "distance", pair_type: pair.pair_type, lag: pair.lag, correct_key: pair.distance_bucket });
  }

  for (const source of plan.source_pairs as SourceProbe[]) {
    captureUnit(trial, `source_${source.item_index}`, [stimBank.get("source_card_frame"), stimBank.get_and_format("source_card_text", { object_label: source.object_label }), stimBank.get("source_prompt_text"), stimBank.get("source_left_label"), stimBank.get("source_right_label")], sourceKeys, source.correct_key, sourceDuration, { condition_id: plan.condition_id, probe_type: "source", object_label: source.object_label, tone_ear: source.tone_ear, correct_key: source.correct_key });
  }

  const summary = trial.unit("sequence_summary").addStim((snapshot) => {
    const metrics = computeSequenceMetrics(snapshot, plan);
    return stimBank.get_and_format("sequence_summary_text", {
      sequence_label: plan.summary_label,
      encoding_accuracy: formatPct(metrics.encoding_accuracy),
      same_order_accuracy: formatPct(metrics.same_order_accuracy),
      boundary_order_accuracy: formatPct(metrics.boundary_order_accuracy),
      source_accuracy: formatPct(metrics.source_accuracy),
      mean_rt_ms: formatMs(metrics.mean_rt_ms),
      next_step_label: plan.next_step_label
    });
  });
  set_trial_context(summary, { trial_id: trial.trial_id, phase: "sequence_summary", deadline_s: null, valid_keys: ["space"], block_id: trial.block_id, condition_id: plan.condition_id, task_factors: { stage: "sequence_summary", sequence_index: plan.sequence_index }, stim_id: "sequence_summary_text" });
  summary.waitAndContinue({ keys: ["space"] });

  trial.finalize((snapshot, _runtime, helpers) => {
    for (const item of plan.encoding_items) finalizeCapture(helpers, snapshot, `encoding_item_${item.item_index}`, `encoding_${item.item_index}`);
    for (const pair of plan.memory_pairs) {
      finalizeCapture(helpers, snapshot, `order_${pair.pair_index}`, `order_${pair.pair_index}`);
      finalizeCapture(helpers, snapshot, `distance_${pair.pair_index}`, `distance_${pair.pair_index}`);
    }
    for (const source of plan.source_pairs) finalizeCapture(helpers, snapshot, `source_${source.item_index}`, `source_${source.item_index}`);
    const metrics = computeSequenceMetrics(snapshot, plan);
    for (const [key, value] of Object.entries(metrics)) helpers.setTrialState(key, value);
  });

  return trial;
}

export { runTrial as run_trial };
export default runTrial;
