import { createDefaultState } from '../src/shared/state.js';
export function createReadyState() {
  const state = createDefaultState();
  const fill = (match: typeof state.draft.match, index: number) => {
    match.time = `${String(13 + index).padStart(2, '0')}:00`;
    match.teamA.name = `Alpha ${index}`; match.teamB.name = `Bravo ${index}`;
    match.teamA.shortName = match.teamA.name; match.teamB.shortName = match.teamB.name;
  };
  state.draft.todayMatchCount = 4;
  state.draft.todayMatches.forEach(fill);
  fill(state.draft.match, 0);
  state.draft.holding.matchCount = 4;
  state.draft.holding.matches.forEach((item, i) => {
    item.timeLabel = `明日 ${14 + i}:00`;
    item.teamA.name = `Alpha ${i}`; item.teamB.name = `Bravo ${i}`;
  });
  state.live = { ...structuredClone(state.draft), ...{ revision: 0, visible: false, bpPlayback: state.live.bpPlayback } };
  return state;
}
