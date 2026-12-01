// Sample cost log (issue E7-3). One row per STT or LLM call, as the backend should record it.
// Rates are placeholders: the real cost comes from each provider's bill and is written by
// apps/api/services/cost. Meetings carry no title or content, so admins see cost, not conversations.

export type CallKind = "stt" | "hint" | "translate" | "summary" | "improvements";

export type CostCall = {
  kind: CallKind;
  model: string; // provider model id, as logged
  count: number; // calls of this kind in the meeting
  units: number; // STT: audio minutes · LLM: tokens (in + out)
  costUsd: number;
};

export type MeetingCost = {
  id: string;
  at: string; // ISO date-time
  durationMin: number;
  calls: CostCall[];
};

export const costPeriod = { from: "2026-11-01", to: "2026-11-30" };

export const meetingCosts: MeetingCost[] = [
  {
    id: "m-2711",
    at: "2026-11-27T18:34:00-03:00",
    durationMin: 32,
    calls: [
      { kind: "stt", model: "stt-streaming", count: 1, units: 64, costUsd: 0.282 },
      { kind: "hint", model: "fast-llm", count: 7, units: 15400, costUsd: 0.019 },
      { kind: "translate", model: "fast-llm", count: 1, units: 900, costUsd: 0.001 },
      { kind: "summary", model: "capable-llm", count: 1, units: 14200, costUsd: 0.071 },
      { kind: "improvements", model: "capable-llm", count: 1, units: 9800, costUsd: 0.049 },
    ],
  },
  {
    id: "m-2511",
    at: "2026-11-25T16:34:00-03:00",
    durationMin: 25,
    calls: [
      { kind: "stt", model: "stt-streaming", count: 1, units: 50, costUsd: 0.22 },
      { kind: "hint", model: "fast-llm", count: 4, units: 8800, costUsd: 0.011 },
      { kind: "summary", model: "capable-llm", count: 1, units: 11100, costUsd: 0.056 },
      { kind: "improvements", model: "capable-llm", count: 1, units: 7600, costUsd: 0.038 },
    ],
  },
  {
    id: "m-2411",
    at: "2026-11-24T09:30:00-03:00",
    durationMin: 47,
    calls: [
      { kind: "stt", model: "stt-streaming", count: 1, units: 94, costUsd: 0.414 },
      { kind: "hint", model: "fast-llm", count: 12, units: 26400, costUsd: 0.033 },
      { kind: "translate", model: "fast-llm", count: 3, units: 2700, costUsd: 0.003 },
      { kind: "summary", model: "capable-llm", count: 1, units: 20900, costUsd: 0.105 },
      { kind: "improvements", model: "capable-llm", count: 1, units: 13800, costUsd: 0.069 },
    ],
  },
  {
    id: "m-2211",
    at: "2026-11-22T08:34:00-03:00",
    durationMin: 18,
    calls: [
      { kind: "stt", model: "stt-streaming", count: 1, units: 36, costUsd: 0.158 },
      { kind: "hint", model: "fast-llm", count: 2, units: 4400, costUsd: 0.006 },
      // Summary failed and was not retried: no summary/improvements cost.
    ],
  },
  {
    id: "m-2011",
    at: "2026-11-20T10:00:00-03:00",
    durationMin: 30,
    calls: [
      { kind: "stt", model: "stt-streaming", count: 1, units: 60, costUsd: 0.264 },
      { kind: "hint", model: "fast-llm", count: 6, units: 13200, costUsd: 0.017 },
      { kind: "translate", model: "fast-llm", count: 2, units: 1800, costUsd: 0.002 },
      { kind: "summary", model: "capable-llm", count: 1, units: 13500, costUsd: 0.068 },
      { kind: "improvements", model: "capable-llm", count: 1, units: 9200, costUsd: 0.046 },
    ],
  },
];

export const isStt = (k: CallKind) => k === "stt";
export const sumCost = (calls: CostCall[], pick: (c: CostCall) => boolean = () => true) =>
  calls.filter(pick).reduce((s, c) => s + c.costUsd, 0);
