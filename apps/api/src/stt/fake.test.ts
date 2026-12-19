import { describe, expect, it } from "vitest";
import { createFakeStt } from "./fake.js";
import { PCM_BYTES_PER_MS } from "./types.js";

const run = async (diarize: boolean) => {
  const log: string[] = [];
  const stream = await createFakeStt({ msPerWord: 10 }).open(
    { lang: "en", diarize },
    {
      onPartial: (t, s) => log.push(`partial|${s === undefined ? "-" : s}|${t.split(" ").length}`),
      onFinal: (t, s) => log.push(`final|${s === undefined ? "-" : s}|${t.split(" ")[0]}`),
      onError: () => {},
    },
  );
  for (let i = 0; i < 60; i++) stream.send(Buffer.alloc(10 * PCM_BYTES_PER_MS));
  stream.close();
  return log;
};

describe("fake stt", () => {
  it("has no voices unless asked", async () => {
    expect((await run(false)).every((l) => l.split("|")[1] === "-")).toBe(true);
  });

  it("alternates two voices and does not know the voice on the first word, like the real service", async () => {
    const log = await run(true);
    expect(log[0]).toBe("partial|null|1");
    expect(
      log
        .filter((l) => l.startsWith("final"))
        .map((l) => l.split("|")[1])
        .slice(0, 3),
    ).toEqual(["speaker_0", "speaker_1", "speaker_0"]);
  });
});
