import type { GraphicDraft, Match, TemplateName } from './state.js';
export function activeTodayMatches(draft: GraphicDraft): Match[];
export function draftContent(draft: GraphicDraft, template?: TemplateName): object;
export function contentFingerprint(draft: GraphicDraft, template?: TemplateName): string;
export function savedDraftFingerprint(draft: GraphicDraft): string;
