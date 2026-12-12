import type {
  BpPlayback,
  GraphicDraft,
  GraphicState,
  HoldingCountdown,
} from './state.js';

export type ControlPreviewData = GraphicDraft & {
  revision?: number;
  visible?: boolean;
  bpPlayback?: BpPlayback;
  holdingCountdown?: HoldingCountdown;
};

export function buildControlPreviewData(
  state: GraphicState,
  draft: GraphicDraft,
  previewMode: 'draft' | 'live',
  bpPreview: BpPlayback,
): ControlPreviewData {
  const draftCountdown: HoldingCountdown = {
    status: 'idle',
    configuredSeconds: draft.holding.countdownDurationSeconds,
    remainingSeconds: draft.holding.countdownDurationSeconds,
    endsAt: 0,
    revision: 0,
  };

  if (previewMode === 'live') return { ...state.live, holdingCountdown: state.holdingCountdown };
  if (draft.template === 'bp') return { ...draft, bpPlayback: bpPreview, holdingCountdown: draftCountdown };
  if (draft.template === 'holding') return { ...draft, holdingCountdown: state.holdingCountdown };
  return { ...draft, holdingCountdown: draftCountdown };
}
