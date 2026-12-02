import { eq } from "drizzle-orm";
import type { Db } from "./client.js";
import { hashPassword } from "../auth/password.js";
import * as t from "./schema.js";

// Sample data that mirrors the web app's preview (apps/web/src/lib/sample-data.ts and meeting-data.ts),
// so the screens show the same content once they read from the API.
// Idempotent: does nothing if the sample company already exists.

/** Development-only credentials for the sample user. Never seeded in production. */
export const SAMPLE = { companySlug: "acme", email: "ana.souza@acme.com", password: "ignis-demo-123" } as const;

type SampleMeeting = {
  startedAt: string;
  durationMin: number;
  status: "ready" | "failed";
  segments: { speaker: "me" | "others"; startMs: number; text: string }[];
  hints: { atMs: number; suggestion: string; gloss: string; trigger: "auto" | "manual"; accepted: boolean }[];
  translations: { atMs: number; sourceText: string; translatedText: string }[];
  summary: { executive: string; topics: string[]; decisions: string[]; nextSteps: string[] } | null;
  improvements: Omit<typeof t.improvements.$inferInsert, "meetingId">[];
};

const meetings: SampleMeeting[] = [
  {
    startedAt: "2026-11-27T18:02:00-03:00",
    durationMin: 32,
    status: "ready",
    segments: [
      { speaker: "others", startMs: 0, text: "Thanks for joining. Can you give us a quick update on the slides?" },
      {
        speaker: "me",
        startMs: 6200,
        text: "Yes. I finish the slides yesterday, but the numbers from the… um… the spreadsheet are still missing.",
      },
      { speaker: "others", startMs: 15800, text: "Okay. Is that blocking the client review on Friday?" },
      { speaker: "me", startMs: 21400, text: "A little. I think we need to postpone the review to Monday." },
      { speaker: "others", startMs: 27900, text: "That works for us. Let's lock Monday and I'll tell the client today." },
      { speaker: "me", startMs: 34100, text: "Great. I pretend to travel in July, so I want to close this before." },
      { speaker: "others", startMs: 41000, text: "Makes sense. Can you send the final deck by Friday end of day?" },
      { speaker: "me", startMs: 46600, text: "Yes, I send it Friday." },
    ],
    hints: [
      { atMs: 9800, suggestion: "spreadsheet", gloss: "planilha", trigger: "auto", accepted: true },
      { atMs: 23000, suggestion: "postpone", gloss: "adiar", trigger: "manual", accepted: true },
    ],
    translations: [
      {
        atMs: 27900,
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
    improvements: [
      {
        dimension: "grammar",
        category: "verb_tense",
        priority: 1,
        whatYouSaid: "I finish the slides yesterday.",
        betterVersion: "I finished the slides yesterday.",
        explanation: "Com “yesterday” o verbo vai para o passado: finished.",
      },
      {
        dimension: "vocabulary",
        category: "false_friend",
        priority: 2,
        whatYouSaid: "I pretend to travel in July.",
        betterVersion: "I intend to travel in July.",
        explanation: "“Pretend” é fingir. Para “pretender” use “intend”.",
      },
      {
        dimension: "strength",
        priority: 3,
        whatYouSaid: "A little. I think we need to postpone the review to Monday.",
        explanation: "Você explicou o bloqueio com clareza e propôs uma solução.",
      },
    ],
  },
  {
    startedAt: "2026-11-25T16:09:00-03:00",
    durationMin: 25,
    status: "ready",
    segments: [
      { speaker: "others", startMs: 0, text: "We got the invoice, but the receipt is missing." },
      { speaker: "me", startMs: 4800, text: "You can send me the receipt? I will check with finance." },
      { speaker: "others", startMs: 10200, text: "Sure. Also, are you open to renegotiate the payment terms?" },
      { speaker: "me", startMs: 16400, text: "Yes, we can renegotiate. Let me talk with my manager first." },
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
    improvements: [
      {
        dimension: "grammar",
        category: "questions",
        priority: 1,
        whatYouSaid: "You can send me the receipt?",
        betterVersion: "Can you send me the receipt?",
        explanation: "Em perguntas, o “can” vem antes de “you”.",
      },
      {
        dimension: "strength",
        priority: 2,
        whatYouSaid: "Yes, we can renegotiate. Let me talk with my manager first.",
        explanation: "Você respondeu com clareza e deixou o próximo passo combinado.",
      },
    ],
  },
  {
    // Kept as "failed" so the web app shows the failure state and its retry.
    startedAt: "2026-11-22T08:16:00-03:00",
    durationMin: 18,
    status: "failed",
    segments: [
      { speaker: "others", startMs: 0, text: "What's the deadline for the rollout?" },
      { speaker: "me", startMs: 3900, text: "The deadline is the end of the month. We have an umbrella plan for the three teams." },
    ],
    hints: [{ atMs: 4500, suggestion: "deadline", gloss: "prazo", trigger: "auto", accepted: false }],
    translations: [],
    summary: null,
    improvements: [],
  },
];

const words: { word: string; native: string; stage: number; timesNeeded: number }[] = [
  { word: "postpone", native: "adiar", stage: 2, timesNeeded: 3 },
  { word: "umbrella", native: "guarda-chuva", stage: 4, timesNeeded: 2 },
  { word: "spreadsheet", native: "planilha", stage: 1, timesNeeded: 2 },
  { word: "receipt", native: "recibo", stage: 3, timesNeeded: 4 },
  { word: "discount", native: "desconto", stage: 1, timesNeeded: 1 },
  { word: "renegotiate", native: "renegociar", stage: 2, timesNeeded: 2 },
  { word: "deadline", native: "prazo", stage: 1, timesNeeded: 1 },
  { word: "invoice", native: "nota fiscal", stage: 3, timesNeeded: 3 },
  { word: "bottleneck", native: "gargalo", stage: 2, timesNeeded: 2 },
  { word: "rollout", native: "implantação", stage: 4, timesNeeded: 1 },
  { word: "headcount", native: "quadro de funcionários", stage: 0, timesNeeded: 1 },
];

const errorStats: { pattern: string; category: string; count: number; lastSeenAt: string }[] = [
  { pattern: "“I finish yesterday” → “I finished yesterday”", category: "verb_tense", count: 9, lastSeenAt: "2026-11-27T18:34:00-03:00" },
  { pattern: "“You can send…?” → “Can you send…?”", category: "questions", count: 7, lastSeenAt: "2026-11-25T16:34:00-03:00" },
  { pattern: "“pretend” → “intend”", category: "false_friend", count: 5, lastSeenAt: "2026-11-27T18:34:00-03:00" },
  { pattern: "“I will travel” → “I'm traveling”", category: "future_plans", count: 4, lastSeenAt: "2026-11-20T10:00:00-03:00" },
  { pattern: "“I need finish” → “I need to finish”", category: "grammar", count: 4, lastSeenAt: "2026-11-18T15:10:00-03:00" },
  { pattern: "“actually” → “currently”", category: "false_friend", count: 3, lastSeenAt: "2026-11-24T09:30:00-03:00" },
  { pattern: "“make a question” → “ask a question”", category: "word_choice", count: 3, lastSeenAt: "2026-11-21T14:00:00-03:00" },
  { pattern: "“informations” → “information”", category: "grammar", count: 2, lastSeenAt: "2026-11-19T11:20:00-03:00" },
  { pattern: "“since two years” → “for two years”", category: "prepositions", count: 2, lastSeenAt: "2026-11-14T16:45:00-03:00" },
  { pattern: "“discuss about” → “discuss”", category: "word_choice", count: 2, lastSeenAt: "2026-11-12T10:15:00-03:00" },
];

/** Inserts the sample company, user, meetings and progress. Returns false if it was already there. */
export async function seedSampleData(db: Db): Promise<boolean> {
  return db.transaction(async (tx) => {
    const existing = await tx.select({ id: t.companies.id }).from(t.companies).where(eq(t.companies.slug, SAMPLE.companySlug));
    if (existing.length > 0) return false;

    const [company] = await tx.insert(t.companies).values({ slug: SAMPLE.companySlug, name: "Acme" }).returning();
    const [user] = await tx
      .insert(t.users)
      .values({
        companyId: company!.id,
        email: SAMPLE.email,
        name: "Ana Souza",
        isAdmin: true,
        passwordHash: await hashPassword(SAMPLE.password),
      })
      .returning();
    const userId = user!.id;

    for (const m of meetings) {
      const startedAt = new Date(m.startedAt);
      const durationS = m.durationMin * 60;
      const [meeting] = await tx
        .insert(t.meetings)
        .values({
          userId,
          status: m.status,
          startedAt,
          endedAt: new Date(startedAt.getTime() + durationS * 1000),
          durationS,
          consentAt: startedAt,
        })
        .returning();
      const meetingId = meeting!.id;

      const segs = await tx
        .insert(t.segments)
        .values(
          m.segments.map((s, i) => ({
            meetingId,
            speaker: s.speaker,
            text: s.text,
            lang: "en" as const,
            startMs: s.startMs,
            endMs: m.segments[i + 1]?.startMs ?? s.startMs + 5000,
          })),
        )
        .returning();

      if (m.hints.length) {
        await tx.insert(t.hints).values(
          m.hints.map((h) => ({
            meetingId,
            triggerType: h.trigger,
            contextSnapshot: "(sample)",
            suggestionsJson: [{ suggestion: h.suggestion, gloss_pt: h.gloss, confidence: 0.9 }],
            atMs: h.atMs,
            shownAt: new Date(startedAt.getTime() + h.atMs),
            accepted: h.accepted,
          })),
        );
      }

      if (m.translations.length) {
        await tx.insert(t.translations).values(
          m.translations.map((tr) => ({
            meetingId,
            sourceSegmentId: segs.find((s) => s.text === tr.sourceText)?.id ?? null,
            sourceText: tr.sourceText,
            translatedText: tr.translatedText,
            direction: "others_to_native" as const,
            atMs: tr.atMs,
          })),
        );
      }

      if (m.summary) {
        await tx.insert(t.summaries).values({
          meetingId,
          executiveSummary: m.summary.executive,
          topicsJson: m.summary.topics,
          decisionsJson: m.summary.decisions,
          nextStepsJson: m.summary.nextSteps,
        });
      }

      if (m.improvements.length) {
        await tx.insert(t.improvements).values(m.improvements.map((i) => ({ ...i, meetingId })));
      }
    }

    await tx.insert(t.words).values(words.map((w) => ({ ...w, userId })));
    await tx.insert(t.errorStats).values(errorStats.map((e) => ({ ...e, userId, lastSeenAt: new Date(e.lastSeenAt) })));
    return true;
  });
}
