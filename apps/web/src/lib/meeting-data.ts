// Sample meeting detail (issues E5-4, E5-5) and overview insights (E6-3).
// Shapes mirror what the API should return; see src/lib/api.ts.

export type Speaker = "me" | "others";
export type Segment = {
  id: string;
  speaker: Speaker;
  /** Which voice it was (lib/speakers.ts). null: the service could not tell. Missing in samples. */
  speakerKey?: string | null;
  text: string;
  startMs: number;
};
export type HintUsed = { atMs: number; suggestion: string; gloss: string; trigger: "auto" | "manual"; accepted: boolean };
export type TranslationDirection = "othersToNative" | "meToMeeting";
export type Translation = {
  id: string;
  atMs: number;
  direction: TranslationDirection;
  /** The transcript line it translates, when it is still there. */
  segmentId?: string | null;
  sourceText: string;
  translatedText: string;
};
export type Summary = { executive: string; topics: string[]; decisions: string[]; nextSteps: string[] };
export type SpeechMetrics = {
  minutesSpoken: number;
  wpm: number;
  wpmRange: [number, number]; // comfortable range for work meetings
  fillers: { count: number; examples: string[] };
  hints: { auto: number; manual: number };
};
/** live → processing → ready | failed */
export type MeetingStatus = "live" | "processing" | "ready" | "failed";
export type ImprovementItem = {
  id: string;
  dimension: "grammar" | "fillers" | "hesitations" | "vocabulary" | "pace" | "strength";
  category: string | null;
  whatYouSaid: string;
  betterVersion: string | null;
  explanation: string;
  priority: number;
  markedForTraining: boolean;
};
export type MeetingDetail = {
  id: string; // same id as the report
  /** ISO date-time the meeting started (real meetings only). */
  startedAt?: string;
  improvements?: ImprovementItem[];
  status: MeetingStatus;
  durationMin: number;
  transcript: Segment[];
  hints: HintUsed[];
  translations: Translation[];
  summary: Summary | null; // null until processing is done
  metrics: SpeechMetrics | null;
};

export const meetingDetails: Record<string, MeetingDetail> = {
  "r-2711": {
    id: "r-2711",
    status: "ready",
    durationMin: 32,
    transcript: [
      { id: "s1", speaker: "others", startMs: 0, text: "Thanks for joining. Can you give us a quick update on the slides?" },
      {
        id: "s2",
        speaker: "me",
        startMs: 6200,
        text: "Yes. I finish the slides yesterday, but the numbers from the… um… the spreadsheet are still missing.",
      },
      { id: "s3", speaker: "others", startMs: 15800, text: "Okay. Is that blocking the client review on Friday?" },
      { id: "s4", speaker: "me", startMs: 21400, text: "A little. I think we need to postpone the review to Monday." },
      { id: "s5", speaker: "others", startMs: 27900, text: "That works for us. Let's lock Monday and I'll tell the client today." },
      { id: "s6", speaker: "me", startMs: 34100, text: "Great. I pretend to travel in July, so I want to close this before." },
      { id: "s7", speaker: "others", startMs: 41000, text: "Makes sense. Can you send the final deck by Friday end of day?" },
      { id: "s8", speaker: "me", startMs: 46600, text: "Yes, I send it Friday." },
    ],
    hints: [
      { atMs: 9800, suggestion: "spreadsheet", gloss: "planilha", trigger: "auto", accepted: true },
      { atMs: 23000, suggestion: "postpone", gloss: "adiar", trigger: "manual", accepted: true },
    ],
    translations: [
      {
        id: "t1",
        atMs: 27900,
        direction: "othersToNative",
        sourceText: "That works for us. Let's lock Monday and I'll tell the client today.",
        translatedText: "Pra nós funciona. Vamos fechar segunda e eu aviso o cliente hoje.",
      },
    ],
    summary: {
      executive:
        "Atualização dos slides para a revisão com o cliente. Os slides estão prontos, mas faltam os números da planilha. Como isso atrasa a revisão, o time decidiu passar a revisão de sexta para segunda. O deck final será enviado na sexta até o fim do dia.",
      topics: ["Andamento dos slides", "Números faltando na planilha", "Data da revisão com o cliente"],
      decisions: ["Revisão com o cliente passa para segunda-feira."],
      nextSteps: ["Enviar o deck final na sexta até o fim do dia.", "Avisar o cliente da nova data hoje."],
    },
    metrics: {
      minutesSpoken: 6,
      wpm: 118,
      wpmRange: [110, 150],
      fillers: { count: 5, examples: ["um", "uh", "you know"] },
      hints: { auto: 1, manual: 1 },
    },
  },
  "r-2511": {
    id: "r-2511",
    status: "ready",
    durationMin: 25,
    transcript: [
      { id: "s1", speaker: "others", startMs: 0, text: "We got the invoice, but the receipt is missing." },
      { id: "s2", speaker: "me", startMs: 4800, text: "You can send me the receipt? I will check with finance." },
      { id: "s3", speaker: "others", startMs: 10200, text: "Sure. Also, are you open to renegotiate the payment terms?" },
      { id: "s4", speaker: "me", startMs: 16400, text: "Yes, we can renegotiate. Let me talk with my manager first." },
    ],
    hints: [{ atMs: 17200, suggestion: "renegotiate", gloss: "renegociar", trigger: "auto", accepted: true }],
    translations: [],
    summary: {
      executive:
        "Conversa com o fornecedor sobre a nota fiscal e o recibo. O recibo ainda não chegou. O fornecedor quer renegociar o prazo de pagamento; a resposta depende do gestor.",
      topics: ["Recibo faltando", "Prazo de pagamento"],
      decisions: [],
      nextSteps: ["Falar com o gestor sobre o novo prazo de pagamento."],
    },
    metrics: {
      minutesSpoken: 4,
      wpm: 104,
      wpmRange: [110, 150],
      fillers: { count: 3, examples: ["uh", "like"] },
      hints: { auto: 1, manual: 0 },
    },
  },
  // Kept as "failed" so the preview shows the failure state and its retry.
  "r-2211": {
    id: "r-2211",
    status: "failed",
    durationMin: 18,
    transcript: [
      { id: "s1", speaker: "others", startMs: 0, text: "What's the deadline for the rollout?" },
      {
        id: "s2",
        speaker: "me",
        startMs: 3900,
        text: "The deadline is the end of the month. We have an umbrella plan for the three teams.",
      },
    ],
    hints: [{ atMs: 4500, suggestion: "deadline", gloss: "prazo", trigger: "auto", accepted: false }],
    translations: [],
    summary: null,
    metrics: null,
  },
};

// ---------- overview insights (E6-3) ----------

export type WeekStat = { week: string; hesitations: number; fillers: number };
/** Last six ISO weeks, oldest first. */
export const weekly: WeekStat[] = [
  { week: "2026-W43", hesitations: 14, fillers: 31 },
  { week: "2026-W44", hesitations: 11, fillers: 27 },
  { week: "2026-W45", hesitations: 12, fillers: 24 },
  { week: "2026-W46", hesitations: 9, fillers: 22 },
  { week: "2026-W47", hesitations: 7, fillers: 19 },
  { week: "2026-W48", hesitations: 5, fillers: 15 },
];
export const minutesSpokenThisWeek = 23;

export type RecurringError = { pattern: string; label: { en: string; pt: string }; count: number; lastSeen: string };
/** Top recurring errors and expressions (error_stats), most frequent first. */
export const recurring: RecurringError[] = [
  {
    pattern: "“I finish yesterday” → “I finished yesterday”",
    label: { en: "Verb tense", pt: "Tempo verbal" },
    count: 9,
    lastSeen: "2026-11-27T18:34:00-03:00",
  },
  {
    pattern: "“You can send…?” → “Can you send…?”",
    label: { en: "Questions", pt: "Perguntas" },
    count: 7,
    lastSeen: "2026-11-25T16:34:00-03:00",
  },
  { pattern: "“pretend” → “intend”", label: { en: "False friend", pt: "Falso cognato" }, count: 5, lastSeen: "2026-11-27T18:34:00-03:00" },
  {
    pattern: "“I will travel” → “I'm traveling”",
    label: { en: "Future plans", pt: "Planos futuros" },
    count: 4,
    lastSeen: "2026-11-20T10:00:00-03:00",
  },
  {
    pattern: "“I need finish” → “I need to finish”",
    label: { en: "Grammar", pt: "Gramática" },
    count: 4,
    lastSeen: "2026-11-18T15:10:00-03:00",
  },
  {
    pattern: "“actually” → “currently”",
    label: { en: "False friend", pt: "Falso cognato" },
    count: 3,
    lastSeen: "2026-11-24T09:30:00-03:00",
  },
  {
    pattern: "“make a question” → “ask a question”",
    label: { en: "Word choice", pt: "Escolha de palavra" },
    count: 3,
    lastSeen: "2026-11-21T14:00:00-03:00",
  },
  { pattern: "“informations” → “information”", label: { en: "Grammar", pt: "Gramática" }, count: 2, lastSeen: "2026-11-19T11:20:00-03:00" },
  {
    pattern: "“since two years” → “for two years”",
    label: { en: "Prepositions", pt: "Preposições" },
    count: 2,
    lastSeen: "2026-11-14T16:45:00-03:00",
  },
  {
    pattern: "“discuss about” → “discuss”",
    label: { en: "Word choice", pt: "Escolha de palavra" },
    count: 2,
    lastSeen: "2026-11-12T10:15:00-03:00",
  },
];
