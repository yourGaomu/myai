// Widths are logical layout units after system insets. A split window can shrink
// without changing orientation, including while a chat or form is being edited.
export const railWidth = 74;
const minimumReadingWidth = 442;
export type PanePreference = { sessions?: boolean; inspector?: boolean };

export function tabletLayout(width: number, chat: boolean, preference: PanePreference) {
  const rail = width >= 600;
  const leftWidth = Math.min(286, Math.max(216, Math.round(width * 0.21)));
  const rightWidth = Math.min(324, Math.max(260, Math.round(width * 0.235)));
  const available = width - (rail ? railWidth : 0);
  const fitsSessions = rail && available >= minimumReadingWidth + leftWidth;
  const fitsBoth = fitsSessions && available >= minimumReadingWidth + leftWidth + rightWidth;
  const fitsInspector = rail && available >= minimumReadingWidth + rightWidth;
  const inspector = chat && fitsInspector && (preference.inspector ?? fitsBoth);
  const sessions = chat && fitsSessions && (preference.sessions ?? true) && (fitsBoth || !inspector);
  const mainWidth = available - (sessions ? leftWidth : 0) - (inspector ? rightWidth : 0);
  return { rail, sessions, inspector, fitsBoth, fitsInspector, fitsSessions, leftWidth, rightWidth, mainWidth };
}
