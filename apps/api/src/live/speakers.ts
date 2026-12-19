// Who said it. A segment has a channel ("me" = the microphone, "others" = the shared tab) and, on the
// "others" channel, the number of the voice inside it (0, 1, 2...), counted in the order the voices
// were first heard in the meeting.
//
// The key the clients see:  "me" · "others:0" · "others:1" ... · null (the voice is not known yet).

export type Channel = "me" | "others";

export const speakerKey = (channel: Channel, voice: number | null): string | null =>
  channel === "me" ? "me" : voice === null ? null : `others:${voice}`;
