import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useApp } from "../lib/app-context";
import { href } from "../lib/router";
import { type Word } from "../lib/sample-data";
import { getWords } from "../lib/insights";
import { think } from "../lib/ignis";
import { canListen, drillWords, exampleFor, listen, saidWord, speak, stopSpeaking } from "../lib/practice";
import { PageHead } from "../components/bits";
import { FlameMark, type FlameState } from "../components/IgnisPresence";

export function Practice() {
  const { t } = useApp();
  const ready = getWords().filter((w) => w.stage >= 1 && w.stage <= 3).length;
  const [run, setRun] = useState(0); // 0: not started; each new number is a fresh session

  return (
    <>
      <PageHead title={t.navPractice} intro={t.practiceIntro} />

      {run ? (
        <QuickPractice key={run} onAgain={() => setRun((r) => r + 1)} onExit={() => setRun(0)} />
      ) : (
        <section className="panel quick-start" aria-labelledby="quick-h">
          <FlameMark state="rest" size={36} />
          <div>
            <h2 id="quick-h" className="panel-title">
              {t.quickTitle}
            </h2>
            <p className="muted small">{t.quickBody}</p>
            {!canListen() && <p className="small quick-note">{t.quickNoVoice}</p>}
            <button type="button" className="btn primary small-btn" onClick={() => setRun(1)} disabled={ready === 0}>
              {t.startPractice}
            </button>
            {ready === 0 && <p className="small muted quick-note">{t.noDrillWords}</p>}
          </div>
        </section>
      )}

      <section className="panel" aria-labelledby="how-h">
        <h2 id="how-h" className="panel-title">
          {t.howItWorks}
        </h2>
        <ol className="steps">
          <li>{t.practiceStep1}</li>
          <li>{t.practiceStep2}</li>
          <li>{t.practiceStep3}</li>
        </ol>
      </section>

      <section className="panel desktop-callout" aria-labelledby="desk-h">
        <h2 id="desk-h">{t.practiceDesktopTitle}</h2>
        <p className="muted">{t.practiceDesktopBody}</p>
        <p className="small">{t.wordsReady(ready)}</p>
      </section>

      <a className="btn small-btn" href={href("words")}>
        {t.seeMyWords}
      </a>
    </>
  );
}

type Phase = "speaking" | "listening" | "checking" | "done";
type Result = { word: Word; recalled: boolean; used: boolean };
const CANCELLED = Symbol("cancelled");
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const praise = ["Nice.", "Good sentence.", "That works."];

/**
 * One short spoken drill. For each word: Ignis says the word the person reached for in their
 * own language and asks for the English one, then asks for a sentence that uses it.
 */
function QuickPractice({ onAgain, onExit }: { onAgain: () => void; onExit: () => void }) {
  const { t } = useApp();
  const items = useMemo(drillWords, []);
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<Phase>("speaking");
  const [line, setLine] = useState<ReactNode>("");
  const [heard, setHeard] = useState("");
  const [micOn, setMicOn] = useState(false);
  const [micNote, setMicNote] = useState("");
  const [typing, setTyping] = useState(!canListen());
  const [typed, setTyped] = useState("");
  const [results, setResults] = useState<Result[]>([]);

  const typingRef = useRef(typing);
  typingRef.current = typing;
  const answerRef = useRef<((s: string) => void) | null>(null);
  const stopMicRef = useRef<() => void>(() => {});
  const inputRef = useRef<HTMLInputElement>(null);

  function startMic() {
    setMicNote("");
    setHeard("");
    setMicOn(true);
    stopMicRef.current = listen(setHeard, (r) => {
      setMicOn(false);
      if ("text" in r) return submit(r.text);
      if (r.error === "denied") {
        setTyping(true);
        setMicNote(t.micDenied);
      } else setMicNote(t.micSilent);
    });
  }

  function submit(text: string) {
    const resolve = answerRef.current;
    answerRef.current = null;
    stopMicRef.current();
    setMicOn(false);
    setTyped("");
    setHeard(text);
    resolve?.(text);
  }

  // The drill runs as one async script. Unmounting (End practice, leaving the page) cancels it.
  useEffect(() => {
    let live = true;
    const guard = () => {
      if (!live) throw CANCELLED;
    };
    const say = async (shown: ReactNode, ...spoken: Array<[string, string?]>) => {
      guard();
      setPhase("speaking");
      setLine(shown);
      for (const [text, lang] of spoken) {
        await speak(text, lang);
        guard();
      }
    };
    const ask = async () => {
      guard();
      setPhase("listening");
      setHeard("");
      const answer = await new Promise<string>((resolve) => {
        answerRef.current = resolve;
        if (!typingRef.current) startMic();
      });
      guard();
      setPhase("checking");
      await think("practice", wait(700));
      guard();
      return answer;
    };

    (async () => {
      const done: Result[] = [];
      await say(t.drillIntroShown(items.length), [`Let's practise ${items.length} words from your meetings. Answer out loud.`]);
      for (const [k, w] of items.entries()) {
        setIndex(k);
        await say(
          <>
            In a meeting you reached for <em lang="pt">{w.native}</em>. What's the word in English?
          </>,
          ["In a meeting you reached for"],
          [w.native, "pt-BR"],
          ["What's the word in English?"],
        );
        const recalled = saidWord(await ask(), w.word);
        await say(recalled ? `Yes, ${w.word}.` : `The word is ${w.word}.`, [recalled ? `Yes, ${w.word}.` : `The word is ${w.word}.`]);

        await say(`Now say a short sentence with “${w.word}”.`, [`Now say a short sentence with ${w.word}.`]);
        const used = saidWord(await ask(), w.word);
        const reply = used ? praise[k % praise.length]! : `Try it like this: ${exampleFor(w)}`;
        await say(reply, [reply]);

        done.push({ word: w, recalled, used });
        setResults([...done]);
      }
      const got = done.filter((r) => r.recalled).length;
      await say(t.drillDone(got, items.length), [`Done. You remembered ${got} of ${items.length}. See you in your next meeting.`]);
      setPhase("done");
    })().catch((e) => {
      if (e !== CANCELLED) throw e;
    });

    return () => {
      live = false;
      stopSpeaking();
      stopMicRef.current();
      answerRef.current = null;
    };
    // The script runs once per session; language changes mid-drill keep the current lines.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // When it's the person's turn and they're typing, put the cursor in the answer box.
  useEffect(() => {
    if (phase === "listening" && typing) inputRef.current?.focus();
  }, [phase, typing]);

  const flame: FlameState =
    phase === "speaking" ? "speaking" : phase === "checking" ? "thinking" : phase === "listening" ? "listening" : "rest";
  const status = phase === "speaking" ? t.drillSpeaking : phase === "checking" ? t.thinkingPractice : t.drillYourTurn;

  if (phase === "done") {
    const got = results.filter((r) => r.recalled).length;
    return (
      <section className="panel drill" aria-labelledby="drill-h">
        <div className="drill-head">
          <FlameMark state="found" size={28} />
          <h2 id="drill-h" className="drill-status">
            {t.drillDone(got, results.length)}
          </h2>
        </div>
        <ul className="drill-results">
          {results.map((r) => (
            <li key={r.word.id}>
              <span className="drill-word" lang="en">
                {r.word.word}
              </span>
              <span className="muted small">{r.word.native}</span>
              <span className={`drill-tag ${r.recalled ? "ok" : ""}`}>{r.recalled ? t.drillRecalled : t.drillMissed}</span>
              <span className={`drill-tag ${r.used ? "ok" : ""}`}>{r.used ? t.drillUsed : t.drillNotUsed}</span>
            </li>
          ))}
        </ul>
        <div className="drill-actions">
          <button type="button" className="btn primary small-btn" onClick={onAgain}>
            {t.practiceAgain}
          </button>
          <button type="button" className="btn small-btn" onClick={onExit}>
            {t.done}
          </button>
        </div>
      </section>
    );
  }

  const yourTurn = phase === "listening";
  return (
    <section className="panel drill" aria-labelledby="drill-h">
      <div className="drill-head">
        <FlameMark state={flame} size={28} />
        <h2 id="drill-h" className="drill-status" role="status" aria-live="polite">
          {status}
        </h2>
        <span className="drill-progress" role="img" aria-label={t.drillProgress(index + 1, items.length)}>
          {items.map((w, k) => (
            <span key={w.id} className={k < results.length ? "on" : k === index ? "now" : ""} />
          ))}
        </span>
      </div>

      <p className="drill-line" aria-live="polite">
        {line}
      </p>

      <p className={`drill-heard ${heard ? "" : "empty"}`}>{heard || (yourTurn && micOn ? t.listeningNow : "")}</p>

      {micNote && (
        <p className="small drill-note" role="alert">
          {micNote}
        </p>
      )}

      <div className="drill-actions">
        {typing ? (
          <form
            className="drill-type"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              if (typed.trim()) submit(typed.trim());
            }}
          >
            <input
              className="input"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={t.typePlaceholder}
              aria-label={t.typePlaceholder}
              disabled={!yourTurn}
              lang="en"
              autoComplete="off"
              ref={inputRef}
            />
            <button type="submit" className="btn primary" disabled={!yourTurn || !typed.trim()}>
              {t.send}
            </button>
          </form>
        ) : (
          <button type="button" className={`mic-btn ${micOn ? "on" : ""}`} disabled={!yourTurn || micOn} onClick={startMic}>
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <rect x="9" y="3" width="6" height="11" rx="3" />
              <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
            </svg>
            {micOn ? t.listeningNow : t.answerByVoice}
          </button>
        )}
        <button type="button" className="btn small-btn" disabled={!yourTurn} onClick={() => submit("")}>
          {t.skip}
        </button>
        <span className="drill-spacer" />
        {canListen() && (
          <button
            type="button"
            className="link-btn small"
            onClick={() => {
              const next = !typing;
              setTyping(next);
              setMicNote("");
              if (next) {
                stopMicRef.current();
                setMicOn(false);
              } else if (yourTurn) startMic();
            }}
          >
            {typing ? t.speakInstead : t.typeInstead}
          </button>
        )}
        <button type="button" className="link-btn small" onClick={onExit}>
          {t.endPractice}
        </button>
      </div>
    </section>
  );
}

export function Placeholder({ title }: { title: string }) {
  const { t } = useApp();
  return (
    <>
      <PageHead title={title} />
      <p className="empty">{t.comingSoonBody}</p>
      <a className="btn small-btn" href={href("overview")}>
        {t.backToOverview}
      </a>
    </>
  );
}
