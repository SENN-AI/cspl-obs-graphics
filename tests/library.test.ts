import { describe, expect, it } from 'vitest';
import {
  addTeamToLibrary,
  createDefaultLibrary,
  detachTeamFromDraft,
  ensureStateLibrary,
  syncDraftWithLibrary,
  updateTeamInLibrary,
} from '../src/shared/library.js';
import { createDefaultState } from '../src/shared/state.js';

describe('CSPL 资料库', () => {
  it('以空战队库和固定 7 张地图启动', () => {
    const library = createDefaultLibrary();

    expect(library.teams).toEqual([]);
    expect(library.maps.map((map) => map.name)).toEqual([
      'Province', 'Rust', 'Hanami', 'Sandstone', 'Breeze', 'Dune', 'Prison',
    ]);
  });

  it('客户端收到旧状态时补齐资料库，避免首屏读取空字段', () => {
    const legacy = createDefaultState();
    delete (legacy as Partial<typeof legacy>).library;

    const migrated = ensureStateLibrary(legacy);

    expect(migrated.library.maps).toHaveLength(7);
    expect(migrated.library.teams).toEqual([]);
  });

  it('客户端收到旧版单首 BP 音频时迁移为随机播放列表', () => {
    const legacy = createDefaultState();
    legacy.draft.bp.audio = { url: '/assets/legacy-bp.mp3', name: 'legacy-bp.mp3' } as unknown as typeof legacy.draft.bp.audio;

    const migrated = ensureStateLibrary(legacy);

    expect(migrated.draft.bp.audio.tracks).toEqual([
      expect.objectContaining({ url: '/assets/legacy-bp.mp3', name: 'legacy-bp.mp3' }),
    ]);
  });

  it('允许无 Logo 战队，并拒绝空名称及不区分大小写的重名', () => {
    let library = createDefaultLibrary();

    expect(() => addTeamToLibrary(library, { id: 'a', name: '', logo: '/a.png' })).toThrow('战队名称不能为空');
    expect(addTeamToLibrary(library, { id: 'a', name: 'KAG', logo: '' }).teams[0].logo).toBe('');

    library = addTeamToLibrary(library, { id: 'a', name: 'KAG', logo: '/kag.png' });
    expect(() => addTeamToLibrary(library, { id: 'b', name: ' kag ', logo: '/other.png' })).toThrow('战队名称不能重复');
  });

  it('最多保存 16 支战队', () => {
    let library = createDefaultLibrary();
    for (let index = 1; index <= 16; index += 1) {
      library = addTeamToLibrary(library, { id: `team-${index}`, name: `TEAM ${index}`, logo: `/team-${index}.png` });
    }

    expect(() => addTeamToLibrary(library, { id: 'team-17', name: 'TEAM 17', logo: '/team-17.png' })).toThrow('战队库最多保存 16 支战队');
  });

  it('资料库修改只同步草稿快照，不改变直播版本', () => {
    const state = createDefaultState();
    let library = addTeamToLibrary(createDefaultLibrary(), { id: 'kag', name: 'KAG', logo: '/kag.png' });
    state.draft.match.teamA = { libraryId: 'kag', id: 'kag', name: 'KAG', logo: '/kag.png' };
    state.live.match.teamA = { libraryId: 'kag', id: 'kag', name: 'KAG', logo: '/kag.png' };

    library = updateTeamInLibrary(library, 'kag', { name: 'KAG ESPORTS', logo: '/kag-new.png' });
    const draft = syncDraftWithLibrary(state.draft, library);

    expect(draft.match.teamA).toMatchObject({ libraryId: 'kag', name: 'KAG ESPORTS', logo: '/kag-new.png' });
    expect(state.live.match.teamA).toMatchObject({ name: 'KAG', logo: '/kag.png' });
  });

  it('资料库修改同步挂机图比赛，但不改变挂机图直播快照', () => {
    const state = createDefaultState();
    let library = addTeamToLibrary(createDefaultLibrary(), { id: 'kag', name: 'KAG', logo: '/kag.png' });
    state.draft.holding.matches[0].teamA = { libraryId: 'kag', id: 'kag', name: 'KAG', logo: '/kag.png' };
    state.live.holding.matches[0].teamA = { libraryId: 'kag', id: 'kag', name: 'KAG', logo: '/kag.png' };

    library = updateTeamInLibrary(library, 'kag', { name: 'KAG ESPORTS', logo: '/kag-new.png' });
    const draft = syncDraftWithLibrary(state.draft, library);

    expect(draft.holding.matches[0].teamA).toMatchObject({ name: 'KAG ESPORTS', logo: '/kag-new.png' });
    expect(state.live.holding.matches[0].teamA).toMatchObject({ name: 'KAG', logo: '/kag.png' });
  });

  it('移除被草稿引用的战队时保留快照并清除资料库 ID', () => {
    const state = createDefaultState();
    state.draft.match.teamA = { libraryId: 'kag', id: 'kag', name: 'KAG', logo: '/kag.png' };

    const draft = detachTeamFromDraft(state.draft, 'kag');

    expect(draft.match.teamA).toEqual({ id: 'kag', name: 'KAG', logo: '/kag.png' });
  });
});
