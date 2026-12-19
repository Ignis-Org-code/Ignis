import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer, type WebSocket } from "ws";
import { createElevenLabsStt, draftSpeaker, speakerRuns, type ElevenLabsModel } from "./elevenlabs.js";
import type { SttHandlers } from "./types.js";

// A local server that speaks the ElevenLabs realtime protocol, as measured against the real service
// (committed_transcript + segment_index, then diarized_transcript with words[].speaker_id).

const word = (text: string, speaker_id: string | null, type = "word") => ({ text, type, speaker_id, start: 0, end: 0 });
const words = (...parts: [string, string | null][]) =>
  parts.flatMap(([t, s], i) => (i ? [word(" ", s, "spacing"), word(t, s)] : [word(t, s)]));

type Server = { url: string; queries: URLSearchParams[]; sockets: WebSocket[]; close: () => Promise<void> };
const servers: Server[] = [];

async function startServer(onAudio: (ws: WebSocket, n: number) => void): Promise<Server> {
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise((r) => wss.once("listening", r));
  const queries: URLSearchParams[] = [];
  const sockets: WebSocket[] = [];
  wss.on("connection", (ws, req) => {
    sockets.push(ws);
    queries.push(new URL(req.url ?? "", "http://x").searchParams);
    let n = 0;
    ws.on("message", () => onAudio(ws, ++n));
  });
  const s = {
    url: `ws://127.0.0.1:${(wss.address() as { port: number }).port}`,
    queries,
    sockets,
    close: () => new Promise<void>((r) => (wss.clients.forEach((c) => c.terminate()), wss.close(() => r()))),
  };
  servers.push(s);
  return s;
}
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

const send = (ws: WebSocket, m: unknown) => ws.send(JSON.stringify(m));
const pcm = Buffer.alloc(3200);

function collect() {
  const log: string[] = [];
  const handlers: SttHandlers = {
    onPartial: (t, s) => log.push(`partial|${s === undefined ? "-" : s}|${t}`),
    onFinal: (t, s) => log.push(`final|${s === undefined ? "-" : s}|${t}`),
    onSpeakersMerged: (a, b) => log.push(`merged|${a}|${b}`),
    onError: (r) => log.push(`error|${r}`),
  };
  return { log, handlers };
}
const until = async (cond: () => boolean) => {
  for (let i = 0; i < 100 && !cond(); i++) await new Promise((r) => setTimeout(r, 20));
  expect(cond()).toBe(true);
};
const open = (url: string, model: ElevenLabsModel, diarize: boolean, extra: { diarizedWaitMs?: number } = {}) => {
  const c = collect();
  const stt = createElevenLabsStt({ apiKey: "k", model, baseUrl: url, ...extra });
  return { ...c, opened: stt.open({ lang: "en", diarize }, c.handlers) };
};

describe("elevenlabs provider", () => {
  it("asks for the model and for diarization only when told to, and refuses diarizing with the older model", async () => {
    const srv = await startServer(() => {});
    const v3 = open(srv.url, "scribe_v3_live", true);
    const v2 = open(srv.url, "scribe_v2_realtime", false);
    (await v3.opened).close();
    (await v2.opened).close();
    const [a, b] = srv.queries;
    expect(a!.get("model_id")).toBe("scribe_v3_live");
    expect(a!.get("diarize")).toBe("true");
    expect(b!.get("model_id")).toBe("scribe_v2_realtime");
    expect(b!.has("diarize")).toBe(false);
    await expect(open(srv.url, "scribe_v2_realtime", true).opened).rejects.toThrow("diarization_needs_scribe_v3_live");
  });

  it("holds a commit until its voices arrive, then delivers one final per voice, in order", async () => {
    const srv = await startServer((ws, n) => {
      if (n !== 1) return;
      send(ws, { message_type: "partial_transcript", text: "Sure", words: words(["Sure", null]) });
      send(ws, { message_type: "partial_transcript", text: "Sure thanks", words: words(["Sure", "speaker_1"], ["thanks", null]) });
      send(ws, { message_type: "committed_transcript", text: "Sure thanks. Can you send it?", segment_index: 4 });
      setTimeout(
        () =>
          send(ws, {
            message_type: "diarized_transcript",
            segment_index: 4,
            text: "Sure thanks. Can you send it?",
            words: words(
              ["Sure", "speaker_1"],
              ["thanks.", "speaker_1"],
              ["Can", "speaker_0"],
              ["you", "speaker_0"],
              ["send", null],
              ["it?", "speaker_0"],
            ),
          }),
        80,
      );
    });
    const { log, opened } = open(srv.url, "scribe_v3_live", true);
    (await opened).send(pcm);
    await until(() => log.filter((l) => l.startsWith("final")).length === 2);
    expect(log).toEqual([
      "partial|null|Sure",
      "partial|speaker_1|Sure thanks",
      "final|speaker_1|Sure thanks.",
      "final|speaker_0|Can you send it?",
    ]);
  });

  it("does not wait forever: a commit without voices leaves with the last draft voice", async () => {
    const srv = await startServer((ws, n) => {
      if (n !== 1) return;
      send(ws, { message_type: "partial_transcript", text: "Hello there", words: words(["Hello", "speaker_0"], ["there", "speaker_0"]) });
      send(ws, { message_type: "committed_transcript", text: "Hello there.", segment_index: 0 });
    });
    const { log, opened } = open(srv.url, "scribe_v3_live", true, { diarizedWaitMs: 60 });
    (await opened).send(pcm);
    await until(() => log.some((l) => l.startsWith("final")));
    expect(log.at(-1)).toBe("final|speaker_0|Hello there.");
  });

  it("does not lose a held sentence when the stream is closed", async () => {
    const srv = await startServer((ws, n) => {
      if (n === 1) send(ws, { message_type: "partial_transcript", text: "Bye", words: words(["Bye", "speaker_0"]) });
      // the commit sent by close() is answered, but its voices never come
      if (n === 2) send(ws, { message_type: "committed_transcript", text: "Bye now.", segment_index: 0 });
    });
    const { log, opened } = open(srv.url, "scribe_v3_live", true);
    const stream = await opened;
    stream.send(pcm);
    await until(() => log.some((l) => l.startsWith("partial")));
    stream.close();
    await until(() => log.some((l) => l.startsWith("final")));
    expect(log.at(-1)).toBe("final|speaker_0|Bye now.");
    expect(log.some((l) => l.startsWith("error"))).toBe(false);
  });

  it("reports merged voices", async () => {
    const srv = await startServer(
      (ws, n) => n === 1 && send(ws, { message_type: "speakers_merged", from_speaker_id: "speaker_2", to_speaker_id: "speaker_0" }),
    );
    const { log, opened } = open(srv.url, "scribe_v3_live", true);
    (await opened).send(pcm);
    await until(() => log.length > 0);
    expect(log).toEqual(["merged|speaker_2|speaker_0"]);
  });

  it("without diarization behaves as before: no voices, finals at once", async () => {
    const srv = await startServer((ws, n) => {
      if (n !== 1) return;
      send(ws, { message_type: "partial_transcript", text: "Hi" });
      send(ws, { message_type: "committed_transcript", text: "Hi there.", segment_index: 0 });
    });
    const { log, opened } = open(srv.url, "scribe_v2_realtime", false);
    (await opened).send(pcm);
    await until(() => log.some((l) => l.startsWith("final")));
    expect(log).toEqual(["partial|-|Hi", "final|-|Hi there."]);
  });

  it("still reports provider errors by type only", async () => {
    const srv = await startServer((ws, n) => n === 1 && send(ws, { message_type: "auth_error", error: "secret detail" }));
    const { log, opened } = open(srv.url, "scribe_v3_live", true);
    (await opened).send(pcm);
    await until(() => log.length > 0);
    expect(log).toEqual(["error|auth_error"]);
  });
});

describe("speaker helpers", () => {
  it("draftSpeaker is the newest known voice, ignoring spaces", () => {
    expect(draftSpeaker(words(["a", null], ["b", "speaker_1"], ["c", null]))).toBe("speaker_1");
    expect(draftSpeaker(words(["a", null]))).toBeNull();
    expect(draftSpeaker(undefined)).toBeNull();
  });
  it("speakerRuns splits on a voice change and keeps unlabeled words with their neighbours", () => {
    expect(speakerRuns(words(["Hi", "speaker_0"], ["there", null], ["Yes", "speaker_1"], ["ok", "speaker_1"]))).toEqual([
      { text: "Hi there", speakerId: "speaker_0" },
      { text: "Yes ok", speakerId: "speaker_1" },
    ]);
    expect(speakerRuns(words(["lonely", null]))).toEqual([{ text: "lonely", speakerId: null }]);
    expect(speakerRuns([])).toEqual([]);
  });
});
