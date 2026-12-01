// Sample data so the web app runs without the backend.
// Shapes mirror what the API is expected to return; see src/lib/api.ts.

/** 0 new · 1 hint shown · 2 used with help · 3 recalled in practice · 4 used on your own */
export type Stage = 0 | 1 | 2 | 3 | 4;

export type Word = {
  id: string;
  word: string; // English word the person needed
  native: string; // what they said / reached for
  stage: Stage;
  timesNeeded: number;
};

export type Correction = {
  kind: "grammar" | "falseFriend" | "wordChoice";
  label: { en: string; pt: string }; // e.g. "Grammar · Verb tense"
  count: number;
  said: string;
  better: string;
  explanation: string; // in the person's own language
};

export type Report = {
  id: string;
  at: string; // ISO date-time
  nextTime: string;
  wentWell: string[];
  corrections: Correction[];
  wordsNeeded: string[]; // Word ids
};

export type WeekMove = { wordId: string; from: Stage; to: Stage };

export const words: Word[] = [
  { id: "postpone", word: "postpone", native: "adiar", stage: 2, timesNeeded: 3 },
  { id: "umbrella", word: "umbrella", native: "guarda-chuva", stage: 4, timesNeeded: 2 },
  { id: "spreadsheet", word: "spreadsheet", native: "planilha", stage: 1, timesNeeded: 2 },
  { id: "receipt", word: "receipt", native: "recibo", stage: 3, timesNeeded: 4 },
  { id: "discount", word: "discount", native: "desconto", stage: 1, timesNeeded: 1 },
  { id: "renegotiate", word: "renegotiate", native: "renegociar", stage: 2, timesNeeded: 2 },
  { id: "deadline", word: "deadline", native: "prazo", stage: 1, timesNeeded: 1 },
  { id: "invoice", word: "invoice", native: "nota fiscal", stage: 3, timesNeeded: 3 },
  { id: "bottleneck", word: "bottleneck", native: "gargalo", stage: 2, timesNeeded: 2 },
  { id: "rollout", word: "rollout", native: "implantação", stage: 4, timesNeeded: 1 },
  { id: "headcount", word: "headcount", native: "quadro de funcionários", stage: 0, timesNeeded: 1 },
];

export const week = {
  label: "2026-W48",
  meetings: 4,
  moves: [
    { wordId: "postpone", from: 1, to: 2 },
    { wordId: "umbrella", from: 3, to: 4 },
    { wordId: "discount", from: 0, to: 1 },
  ] as WeekMove[],
  needed: [
    { wordId: "spreadsheet", times: 2 },
    { wordId: "deadline", times: 1 },
  ],
};

export const reports: Report[] = [
  {
    id: "r-2711",
    at: "2026-11-27T18:34:00-03:00",
    nextTime: "Passado dos verbos regulares.",
    wentWell: [
      "Você explicou o bloqueio com clareza.",
      "Boa pergunta ao cliente sobre o prazo.",
    ],
    corrections: [
      {
        kind: "grammar",
        label: { en: "Grammar · Verb tense", pt: "Gramática · Tempo verbal" },
        count: 2,
        said: "I finish the slides yesterday.",
        better: "I finished the slides yesterday.",
        explanation: "Com “yesterday” o verbo vai para o passado: finished.",
      },
      {
        kind: "falseFriend",
        label: { en: "False friend", pt: "Falso cognato" },
        count: 1,
        said: "I pretend to travel in July.",
        better: "I intend to travel in July.",
        explanation: "“Pretend” é fingir. Para “pretender” use “intend”.",
      },
    ],
    wordsNeeded: ["postpone", "spreadsheet"],
  },
  {
    id: "r-2511",
    at: "2026-11-25T16:34:00-03:00",
    nextTime: "Perguntas com “do” e “does”.",
    wentWell: ["Você resumiu a reunião no final, sem ajuda."],
    corrections: [
      {
        kind: "grammar",
        label: { en: "Grammar · Questions", pt: "Gramática · Perguntas" },
        count: 1,
        said: "You can send me the receipt?",
        better: "Can you send me the receipt?",
        explanation: "Em perguntas, o “can” vem antes de “you”.",
      },
    ],
    wordsNeeded: ["receipt", "renegotiate", "invoice"],
  },
  {
    id: "r-2211",
    at: "2026-11-22T08:34:00-03:00",
    nextTime: "Continue falando nas reuniões de planejamento.",
    wentWell: ["Frases completas do começo ao fim.", "Você usou “umbrella” sozinho."],
    corrections: [],
    wordsNeeded: ["deadline"],
  },
];

export const wordById = (id: string) => words.find((w) => w.id === id);
