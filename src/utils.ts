export type EncodingItem = { item_index: number; object_label: string; object_context: string; correct_key: string; tone_ear: string; tone_frequency_hz: number; tone_asset_id: string; event_index: number };
export type MemoryPair = { pair_index: number; left_label: string; right_label: string; pair_type: string; lag: number; distance_bucket: string; correct_key: string };
export type SourceProbe = { item_index: number; object_label: string; tone_ear: string; correct_key: string };
export type SequencePlan = { condition_id: string; sequence_role: string; sequence_index: number; is_practice: boolean; encoding_items: EncodingItem[]; distractor_items: Array<{ trial_index: number; arrow_symbol: string; correct_key: string }>; memory_pairs: MemoryPair[]; source_pairs: SourceProbe[]; summary_label: string; next_step_label: string };

const INDOOR = ["chair","lamp","mug","pillow","couch","table","clock","keyboard","notebook","toaster","mirror","plate","fork","spoon","cup","blanket","drawer","cabinet","vase","radio","camera","printer","towel","fan"];
const OUTDOOR = ["tree","bicycle","shovel","mailbox","bench","tent","tractor","kite","ladder","hose","wheelbarrow","wagon","umbrella","fence","lawnmower","swing","canoe","backpack","helmet","skateboard","rake","truck","scooter","signpost"];
const TONES = [392, 440, 494, 523, 587, 659];

function shuffle<T>(items: T[], seed: number): T[] {
  let value = seed >>> 0;
  const random = () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let t = Math.imul(value ^ (value >>> 15), 1 | value);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [...items];
  for (let idx = out.length - 1; idx > 0; idx -= 1) {
    const swap = Math.floor(random() * (idx + 1));
    [out[idx], out[swap]] = [out[swap], out[idx]];
  }
  return out;
}

function label(word: string): string {
  return word.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function bucket(lag: number): string {
  if (lag <= 2) return "1";
  if (lag <= 4) return "2";
  if (lag <= 6) return "3";
  return "4";
}

export function formatPct(value: unknown): string {
  const number = Number(value);
  return Number.isFinite(number) ? `${(number * 100).toFixed(1)}%` : "n/a";
}

export function formatMs(value: unknown): string {
  const number = Number(value);
  return Number.isFinite(number) ? `${number.toFixed(1)} ms` : "n/a";
}

export function buildSequencePlan(settings: Record<string, unknown>, condition: string, blockIdx: number): SequencePlan {
  const sequenceIndex = condition.includes("practice") ? 0 : Number((condition.match(/(\d+)$/) ?? ["1"])[0]);
  const isPractice = condition.includes("practice");
  const seed = Number(settings.overall_seed ?? 54054) + blockIdx * 1009;
  const sequenceCount = Math.max(4, Number(settings.sequence_trial_count ?? 32));
  const eventLength = Math.max(2, Number(settings.event_length_items ?? 8));
  const indoor = shuffle(INDOOR, seed + 11);
  const outdoor = shuffle(OUTDOOR, seed + 23);
  const encoding_items: EncodingItem[] = [];
  for (let idx = 0; idx < sequenceCount; idx += 1) {
    const indoorItem = idx % 2 === 0;
    const word = indoorItem ? indoor[Math.floor(idx / 2) % indoor.length] : outdoor[Math.floor(idx / 2) % outdoor.length];
    const eventIndex = Math.floor(idx / eventLength);
    const ear = eventIndex % 2 === 0 ? "left" : "right";
    const freq = TONES[(sequenceIndex + eventIndex) % TONES.length];
    encoding_items.push({ item_index: idx, object_label: label(word), object_context: indoorItem ? "indoor" : "outdoor", correct_key: indoorItem ? "f" : "j", tone_ear: ear, tone_frequency_hz: freq, tone_asset_id: `tone_${ear}_${freq}`, event_index: eventIndex });
  }
  const memory_pairs: MemoryPair[] = [];
  for (let idx = 0; idx < 8; idx += 1) {
    const left = idx * 2;
    const right = Math.min(sequenceCount - 1, left + (idx < 4 ? 1 : eventLength));
    const pairType = idx < 4 ? "same_context" : "boundary_spanning";
    memory_pairs.push({ pair_index: idx, left_label: encoding_items[left].object_label, right_label: encoding_items[right].object_label, pair_type: pairType, lag: right - left, distance_bucket: bucket(right - left), correct_key: "f" });
  }
  const source_pairs = encoding_items.slice(0, Math.max(1, Number(settings.source_probe_count ?? 8))).map((item) => ({ item_index: item.item_index, object_label: item.object_label, tone_ear: item.tone_ear, correct_key: item.tone_ear === "left" ? "f" : "j" }));
  const distractorCount = Math.max(1, Math.round(Number(settings.distractor_duration_s ?? 45) / Number(settings.distractor_trial_duration_s ?? 1.5)));
  const distractor_items = Array.from({ length: distractorCount }, (_, idx) => ({ trial_index: idx, arrow_symbol: idx % 2 === 0 ? "←" : "→", correct_key: idx % 2 === 0 ? "left" : "right" }));
  return { condition_id: condition, sequence_role: isPractice ? "practice" : "test", sequence_index: sequenceIndex, is_practice: isPractice, encoding_items, memory_pairs, source_pairs, distractor_items, summary_label: isPractice ? "Practice Complete" : "Sequence Complete", next_step_label: isPractice ? "Press space to begin the scored sequences." : "Press space to continue." };
}

function boolValue(value: unknown): boolean {
  return value === true || value === 1 || String(value).toLowerCase() === "true";
}

function numericValue(value: unknown): number | null {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function meanMetric(rows: Array<Record<string, unknown>>, key: string): number | null {
  const values = rows.map((row) => numericValue(row[key])).filter((value): value is number => value != null);
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

export function summarizeRows(rows: Array<Record<string, unknown>>): Record<string, unknown> {
  const sequenceRows = rows.filter((row) => row.encoding_accuracy !== undefined || row.mean_rt_s !== undefined);
  if (sequenceRows.length > 0) {
    const meanRtS = meanMetric(sequenceRows, "mean_rt_s");
    return {
      encoding_accuracy: formatPct(meanMetric(sequenceRows, "encoding_accuracy")),
      order_accuracy: formatPct(meanMetric(sequenceRows, "order_accuracy")),
      same_order_accuracy: formatPct(meanMetric(sequenceRows, "same_order_accuracy")),
      boundary_order_accuracy: formatPct(meanMetric(sequenceRows, "boundary_order_accuracy")),
      source_accuracy: formatPct(meanMetric(sequenceRows, "source_accuracy")),
      mean_rt_ms: formatMs(meanRtS == null ? null : meanRtS * 1000),
      total_timeouts: sequenceRows.reduce((sum, row) => sum + Number(row.total_timeouts ?? 0), 0),
      total_sequences: new Set(sequenceRows.map((row) => row.block_id)).size,
      total_elapsed_min: "n/a"
    };
  }

  const enc = rows.filter((row) => String(row.probe_type) === "encoding");
  const order = rows.filter((row) => String(row.probe_type) === "order");
  const source = rows.filter((row) => String(row.probe_type) === "source");
  const all = rows.filter((row) => row.response_correct !== undefined);
  const acc = (items: Array<Record<string, unknown>>) => items.length ? items.filter((row) => boolValue(row.response_correct)).length / items.length : null;
  const rts = all.map((row) => Number(row.response_rt)).filter(Number.isFinite);
  return {
    encoding_accuracy: formatPct(acc(enc)),
    order_accuracy: formatPct(acc(order)),
    same_order_accuracy: formatPct(acc(order.filter((row) => String(row.pair_type) === "same_context"))),
    boundary_order_accuracy: formatPct(acc(order.filter((row) => String(row.pair_type) === "boundary_spanning"))),
    source_accuracy: formatPct(acc(source)),
    mean_rt_ms: formatMs(rts.length ? (rts.reduce((sum, value) => sum + value, 0) / rts.length) * 1000 : null),
    total_timeouts: all.filter((row) => boolValue(row.timed_out)).length,
    total_sequences: new Set(rows.map((row) => row.block_id)).size,
    total_elapsed_min: "n/a"
  };
}
