// Who said a line: name, colour and a shape of its own, so it never depends on colour alone (#100).
import { speakerTone } from "../lib/speakers";

const shapes = [
  <rect x="1" y="1" width="8" height="8" rx="1" />,
  <path d="M5 .8 9.4 9H.6z" />,
  <path d="M5 0l5 5-5 5-5-5z" />,
  <circle cx="5" cy="5" r="3.6" fill="none" stroke="currentColor" strokeWidth="2.4" />,
  <path d="M3.5 0h3v3.5H10v3H6.5V10h-3V6.5H0v-3h3.5z" />,
];

export function SpeakerTag({ name, speakerKey }: { name: string; speakerKey: string | null }) {
  const tone = speakerTone(speakerKey);
  return (
    <span className="speaker" data-tone={tone}>
      {tone !== "none" && (
        <svg width="8" height="8" viewBox="0 0 10 10" aria-hidden="true" fill="currentColor">
          {tone === "me" ? <circle cx="5" cy="5" r="5" /> : shapes[tone]}
        </svg>
      )}
      {name}
    </span>
  );
}
