import { activeTodayMatches } from './draft-content.mjs';

const MAX_VIDEO_BYTES = 1024 * 1024 * 1024;
/** @type {(value: unknown) => string} */
const nameKey = (value) => String(value || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();

/**
 * @param {import('./state.ts').GraphicDraft} draft
 * @param {import('./state.ts').TemplateName} [template]
 * @returns {{
 *   valid: boolean
 *   errors: string[]
 *   issues: Array<{ severity: 'error', path: string, message: string, section: string }>
 * }}
 */
export function validateDraftForTemplate(draft, template = draft?.template) {
  /** @type {Array<{ severity: 'error', path: string, message: string, section: string }>} */
  const issues = [];
  /** @param {string} path @param {string} message @param {string} section */
  const add = (path, message, section) => issues.push({ severity: 'error', path, message, section });
  /** @param {any} item @param {string} path @param {string} label @param {boolean} [holding] */
  const match = (item, path, label, holding = false) => {
    const section = holding ? 'holding-matches' : template === 'bp' ? 'bp-setup' : template === 'today' ? `today-match-${path.split('.')[1]}` : 'matchup-teams';
    for (const side of ['teamA', 'teamB']) if (!nameKey(item?.[side]?.name)) add(`${path}.${side}`, `${label}：${side === 'teamA' ? '左方' : '右方'}战队名称不能为空`, section);
    const time = holding ? item?.timeLabel : item?.time;
    if (holding ? !String(time || '').trim() : !/^([01]\d|2[0-3]):[0-5]\d$/.test(time || '')) add(`${path}.${holding ? 'timeLabel' : 'time'}`, `${label}：${holding ? '比赛时间不能为空' : '比赛时间必须使用 00:00–23:59（HH:MM）'}`, template === 'matchup' ? 'matchup-info' : section);
    if ((item?.teamA?.libraryId && item.teamA.libraryId === item?.teamB?.libraryId) || (nameKey(item?.teamA?.name) && nameKey(item.teamA.name) === nameKey(item?.teamB?.name))) add(`${path}.teamB`, `${label}：同一场比赛不能选择相同战队`, section);
    if (!holding && !['BO1', 'BO3', 'BO5'].includes(item?.bestOf)) add(`${path}.bestOf`, `${label}：赛制必须为 BO1、BO3 或 BO5`, section);
  };
  if (!draft?.season?.trim()) add('season', '赛季名称不能为空', 'general');
  if (template === 'today') {
    if (draft?.todayMatchCount !== undefined && ![1, 2, 3, 4].includes(draft.todayMatchCount)) add('todayMatchCount', '赛程预告必须显示 1–4 场比赛', 'today-count');
    if (!Array.isArray(draft?.todayMatches) || draft.todayMatches.length !== 4) add('todayMatches', '赛程预告必须保留 4 个比赛位置', 'today-count');
    else activeTodayMatches(draft).forEach((item, index) => match(item, `todayMatches.${index}`, `赛程第 ${index + 1} 场`));
  } else if (template === 'matchup' || template === 'bp') {
    match(draft?.match, 'match', '本场比赛');
    if (template === 'bp') {
      const bp = draft?.bp;
      if (!['BO1', 'BO3', 'BO5'].includes(bp?.mode) || bp?.mode !== draft?.match?.bestOf) add('bp.mode', 'BP 赛制必须与本场比赛一致', 'bp-setup');
      if (!Array.isArray(bp?.maps) || bp.maps.length !== 7) add('bp.maps', '地图 BP 必须保留 7 个地图位置', 'bp-maps');
      else {
        const ids = new Set();
        bp.maps.forEach((map, index) => {
          const id = nameKey(map?.libraryId || map?.id || map?.name);
          if (!id || !nameKey(map?.name) || ids.has(id)) add(`bp.maps.${index}`, `BP 第 ${index + 1} 张地图：地图不能为空或重复`, 'bp-maps');
          ids.add(id);
        });
      }
      const sideKeys = /** @type {Array<'map3' | 'map4' | 'map5' | 'map6' | 'map7'>} */ (bp?.mode === 'BO1' ? ['map7'] : bp?.mode === 'BO5' ? ['map3', 'map4', 'map5', 'map6', 'map7'] : ['map3', 'map4', 'map7']);
      sideKeys.forEach((key) => { if (!['T', 'CT'].includes(/** @type {string} */ (bp?.sideChoices?.[key]))) add(`bp.sideChoices.${key}`, `${key}：请选择 T 或 CT 阵营`, 'bp-sides'); });
    }
  } else if (template === 'holding') {
    const h = draft?.holding;
    if (String(h?.stageLabel || '').length > 24) add('holding.stageLabel', '挂机图赛事阶段文案不能超过 24 个字符', 'holding-matches');
    if (![1, 2, 3, 4].includes(h?.matchCount)) add('holding.matchCount', '挂机图必须显示 1–4 场比赛', 'holding-matches');
    if (!Array.isArray(h?.matches) || h.matches.length !== 4) add('holding.matches', '挂机图必须保留 4 个比赛位置', 'holding-matches');
    else h.matches.slice(0, h.matchCount).forEach((item, index) => {
      match(item, `holding.matches.${index}`, `中场第 ${index + 1} 场`, true);
      for (const side of /** @type {Array<'scoreA' | 'scoreB'>} */ (['scoreA', 'scoreB'])) if (!Number.isInteger(item?.[side]) || item[side] < 0 || item[side] > 99) add(`holding.matches.${index}.${side}`, `中场第 ${index + 1} 场：比分必须是 0–99 的整数`, 'holding-matches');
    });
    if (!Number.isInteger(h?.countdownDurationSeconds) || h.countdownDurationSeconds < 1 || h.countdownDurationSeconds > 5999) add('holding.countdownDurationSeconds', '挂机图倒计时必须在 00:01–99:59 之间', 'holding-countdown');
    if (!Array.isArray(h?.announcements) || h.announcements.length > 5 || h.announcements.some((a) => String(a).length > 120)) add('holding.announcements', '挂机图公告最多 5 条，单条不能超过 120 个字符', 'holding-announcements');
    if (!Array.isArray(h?.sponsors) || h.sponsors.length !== 3) add('holding.sponsors', '挂机图必须保留 3 个赞助商位置', 'holding-sponsors');
    if (!Array.isArray(h?.videos) || h.videos.length > 20 || h.videos.some((v) => !v?.id || !v?.name || !String(v.url || '').startsWith('/assets/videos/') || !['video/mp4', 'video/webm'].includes(v.mimeType) || !Number.isInteger(v.sizeBytes) || v.sizeBytes < 1 || v.sizeBytes > MAX_VIDEO_BYTES || (v.visible !== undefined && typeof v.visible !== 'boolean') || (v.muted !== undefined && typeof v.muted !== 'boolean'))) add('holding.videos', '挂机图视频配置无效（最多 20 个 MP4／WebM，单个不超过 1 GB）', 'holding-videos');
    if (typeof h?.videoAudioEnabled !== 'boolean') add('holding.videoAudioEnabled', '挂机图视频声音开关无效', 'holding-videos');
  } else add('template', '请选择有效模板', 'general');
  return { valid: issues.length === 0, errors: [...new Set(issues.map((issue) => issue.message))], issues };
}

/**
 * @param {import('./state.ts').GraphicDraft} draft
 * @param {import('./state.ts').TemplateName} [template]
 * @param {(url: string) => boolean} [assetExists]
 * @returns {ReturnType<typeof validateDraftForTemplate> & {
 *   warnings: Array<{ severity: 'warning', path: string, message: string, section: string }>
 *   information: string[]
 * }}
 */
export function checkReadiness(draft, template = draft.template, assetExists = (_url) => true) {
  const validation = validateDraftForTemplate(draft, template);
  /** @type {Array<{ severity: 'warning', path: string, message: string, section: string }>} */
  const warnings = [];
  /** @param {string | undefined} url @param {string} path @param {string} message @param {string} section */
  const image = (url, path, message, section) => {
    if (!url || !assetExists(url)) warnings.push({ severity: 'warning', path, message: `${message}：${url ? '引用文件缺失' : '尚未上传'}`, section });
  };
  /** @param {import('./state.ts').Match | import('./state.ts').HoldingMatch} item @param {string} path @param {string} label @param {string} section */
  const teams = (item, path, label, section) => {
    image(item?.teamA?.logo, `${path}.teamA`, `${label} ${item?.teamA?.name || '左方'} Logo`, section);
    image(item?.teamB?.logo, `${path}.teamB`, `${label} ${item?.teamB?.name || '右方'} Logo`, section);
  };
  if (template === 'today') activeTodayMatches(draft).forEach((item, i) => teams(item, `todayMatches.${i}`, `赛程第 ${i + 1} 场`, `today-match-${i}`));
  else if (template === 'holding') draft.holding.matches.slice(0, draft.holding.matchCount).forEach((item, i) => teams(item, `holding.matches.${i}`, `中场第 ${i + 1} 场`, 'holding-matches'));
  else {
    teams(draft.match, 'match', '本场', template === 'bp' ? 'bp-setup' : 'matchup-teams');
    if (template === 'bp') draft.bp.maps.forEach((map, i) => image(map.image, `bp.maps.${i}`, `${map.name} 地图背景`, 'bp-maps'));
  }
  return { ...validation, warnings, information: ['未配置的可选音频、视频和赞助商不会阻止上屏。'] };
}
