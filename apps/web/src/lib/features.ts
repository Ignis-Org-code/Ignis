// Pages that are built but not offered yet (My words, Practice, Costs). They are left out of the menu
// and their addresses show "page not found". Take a name out of this list to bring the page back.
const COMING_LATER = new Set(["words", "practice", "costs"]);

export const isComingLater = (page: string) => COMING_LATER.has(page);

/** "Train this" on a report feeds Practice, so it shows only when Practice does. */
export const trainingOn = !isComingLater("practice");
