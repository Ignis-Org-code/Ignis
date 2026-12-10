// Readable names for the improvement categories the AI returns (#67). The model writes them as
// snake_case and may invent new ones, so anything unknown still reads well: "word_order" → "Word order".
import type { Lang } from "./i18n";
import type { ImprovementItem } from "./meeting-data";

const labels: Record<string, Record<Lang, string>> = {
  verb_tense: { en: "Verb tense", pt: "Tempo verbal" },
  false_friend: { en: "False friend", pt: "Falso cognato" },
  questions: { en: "Asking questions", pt: "Formar perguntas" },
  word_order: { en: "Word order", pt: "Ordem das palavras" },
  prepositions: { en: "Prepositions", pt: "Preposições" },
  articles: { en: "Articles", pt: "Artigos" },
  plurals: { en: "Plurals", pt: "Plural" },
  pronouns: { en: "Pronouns", pt: "Pronomes" },
  subject_verb_agreement: { en: "Subject–verb agreement", pt: "Concordância verbal" },
  collocation: { en: "Word combinations", pt: "Combinação de palavras" },
  phrasal_verbs: { en: "Phrasal verbs", pt: "Phrasal verbs" },
  word_choice: { en: "Word choice", pt: "Escolha de palavra" },
  formality: { en: "Tone and formality", pt: "Tom e formalidade" },
  fillers: { en: "Filler words", pt: "Palavras de preenchimento" },
  hesitations: { en: "Hesitations", pt: "Hesitações" },
  pronunciation: { en: "Pronunciation", pt: "Pronúncia" },
};

/** "verb_tense" → "Tempo verbal"; an unknown "some_new_thing" → "Some new thing". */
export function categoryLabel(category: string, lang: Lang): string {
  const key = category
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  const known = labels[key];
  if (known) return known[lang];
  const words = category.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Fillers and hesitations point at how something was said, not at a sentence to rewrite. */
export const isSpeechHabit = (i: Pick<ImprovementItem, "dimension">) => i.dimension === "fillers" || i.dimension === "hesitations";

/** The label above an item: its category, or for speech habits without one, the habit itself. */
export function improvementLabel(i: Pick<ImprovementItem, "dimension" | "category">, lang: Lang): string | null {
  if (i.category) return categoryLabel(i.category, lang);
  return isSpeechHabit(i) ? categoryLabel(i.dimension, lang) : null;
}
