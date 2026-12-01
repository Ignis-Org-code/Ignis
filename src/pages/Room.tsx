// Join a room: starts Ignis for a meeting. The live card opens on top of the call.
import { useApp } from "../lib/app-context";
import { startMeeting, useIgnis } from "../lib/ignis";
import { canKeepOnTop, keepCardOnTop } from "../components/LiveCard";
import { PageHead } from "../components/bits";

export function Room() {
  const { t } = useApp();
  const { meeting } = useIgnis();

  return (
    <>
      <PageHead title={t.navJoinRoom} intro={t.roomIntro} />
      <section className="panel" aria-labelledby="room-h">
        <h2 id="room-h" className="panel-title">
          {meeting ? t.roomLive : t.roomReady}
        </h2>
        <p className="muted small">{canKeepOnTop() ? t.roomOnTop : t.keepOnTopUnsupported}</p>
        {!meeting && (
          <button
            type="button"
            className="btn primary small-btn room-start"
            onClick={() => {
              startMeeting();
              void keepCardOnTop(); // same click: browsers only open the on-top window from one
            }}
          >
            {t.startMeeting}
          </button>
        )}
      </section>
      <p className="notice small">{t.roomPreview}</p>
    </>
  );
}
