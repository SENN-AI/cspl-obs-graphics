import type { LibraryState, Match } from '../shared/state.js';
import { emptyMatch, modes, resolveTeam, sameTeam, statuses, type SeasonEvent, type SeasonMatch } from './model.js';

const columns = {
  date: ['日期', '比赛日期', 'date'],
  time: ['开赛时间', '时间', '比赛时间', 'time'],
  teamA: ['左方', '左队', '主队', '队伍1', '战队1', '队伍a', '战队a', 'teama', 'team1', 'home', 'a'],
  teamB: ['右方', '右队', '客队', '队伍2', '战队2', '队伍b', '战队b', 'teamb', 'team2', 'away', 'b'],
  pair: ['对阵', '比赛', 'match', 'matchup'],
  bestOf: ['赛制', 'bo', 'bestof', 'mode', 'format'],
  stage: ['阶段', '赛事阶段', '比赛阶段', '轮次', 'stage', 'round'],
  note: ['备注', '内部备注', 'note', 'notes'],
  score: ['比分', 'score'],
  status: ['状态', '赛况', 'status'],
};
type Column = keyof typeof columns;
type Fields = Partial<Record<Column, string>>;
type Row = { line: number; data: Fields };
export type ScheduleInput = { line: number; match: SeasonMatch; fields: Fields };
const datePattern = /(?<!\d)(?:(\d{4})[年./-])?(\d{1,2})[月./-](\d{1,2})[日号]?(?!\d)/;
const clockPattern = /(?<!\d)(\d{1,2})(?::(\d{1,2})|[点时](?:(\d{1,2})分?|半)?)(?!\d)/;
const modePattern = /\bbo\s*\d+\b|[一三五]局[一二两三]胜/i;
const pad = (s: string) => s.padStart(2, '0');
const clean = (s: string) => s.normalize('NFKC').trim();

function column(s: string) {
  const name = clean(s).toLowerCase().replace(/[\s_-]/g, '');
  return (Object.keys(columns) as Column[]).find(key => columns[key].includes(name));
}

function parseDate(text: string, date: string) {
  const found = clean(text).match(datePattern);
  if (!found || found[0] !== clean(text)) throw new Error('日期格式应为 年-月-日 或 月/日');
  const value = [found[1] || date.substring(0, 4), pad(found[2]), pad(found[3])].join('-');
  const stamp = Date.parse(value);
  if (!Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0, 10) !== value) throw new Error('日期无效，缺少年份时请先选默认日期');
  return value;
}

function parseClock(text: string) {
  const found = clean(text).match(clockPattern);
  if (!found || found[0] !== clean(text)) throw new Error('时间格式应为 HH:MM');
  const minutes = found[2] ?? found[3] ?? (found[0].endsWith('半') ? '30' : '00');
  if (+found[1] > 23 || +minutes > 59) throw new Error('时间超出 00:00–23:59');
  return pad(found[1]) + ':' + pad(minutes);
}

function parseMode(text: string) {
  const mode = clean(text).replace(/\s+/g, '').toUpperCase()
    .replace('一局一胜', 'BO1').replace(/三局[二两]胜/, 'BO3').replace('五局三胜', 'BO5').replace(/^(\d+)$/, 'BO$1');
  if (!modes.some(item => item === mode)) throw new Error('仅支持 BO1、BO3、BO5');
  return mode;
}

function parseStatus(text: string) {
  const status = (Object.keys(statuses) as Match['status'][]).find(s => s === text.toLowerCase() || text === statuses[s]);
  if (status) return status;
  if (['待赛', '未开赛', '待开始'].includes(text)) return 'upcoming';
  if (['已完赛', '完赛'].includes(text)) return 'finished';
  throw new Error('赛况应为未开始、进行中或已结束');
}

function pair(text: string) {
  const words = text.split(/\s+(?:vs?\.?|[-—–]|对)\s+|对阵|对战/i);
  const parts = words.length === 1 ? text.split(/VS\.?/i) : words;
  if (parts.length !== 2 || parts.some(s => !s.trim())) throw new Error('请用「左队 vs 右队」标明一场对阵');
  return { teamA: parts[0].trim(), teamB: parts[1].trim() };
}

function fromObject(object: unknown): Fields {
  if (!object || typeof object !== 'object' || Array.isArray(object)) throw new Error('需要一行比赛数据');
  const fields: Fields = {};
  for (const [rawKey, rawValue] of Object.entries(object)) {
    const key = column(rawKey);
    if (!key || rawValue == null) continue;
    if (key in fields) throw new Error('表头重复 ' + rawKey);
    const value = (key === 'teamA' || key === 'teamB') && typeof rawValue === 'object' ? rawValue.name : rawValue;
    if (!['string', 'number'].includes(typeof value)) throw new Error('字段格式错误 ' + rawKey);
    fields[key] = String(value).trim();
  }
  return fields;
}

function jsonRows(text: string): Row[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('JSON 格式错误，请检查引号和括号');
  }
  const items = value && typeof value === 'object' && 'matches' in value ? value.matches : value;
  if (!Array.isArray(items) && value !== items) throw new Error('matches 应为数组');
  return (Array.isArray(items) ? items : [items]).map((item, i) => ({ line: i + 1, data: fromObject(item) }));
}

function cells(text: string, separator: string) {
  const rows: { line: number; values: string[] }[] = [];
  let values: string[] = [];
  let field = '';
  let quoted = false;
  let closed = false;
  let line = 1;
  let start = 1;
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i] ?? '\n';
    if (ch === '\n') line++;
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
      continue;
    }
    if (ch === separator || ch === '\n') {
      values.push(field.trim());
      field = '';
      closed = false;
      if (ch === '\n') {
        if (values.some(Boolean)) rows.push({ line: start, values });
        values = [];
        start = line;
      }
      continue;
    }
    if (closed && ch.trim()) throw new Error('第 ' + start + ' 行引号后多出内容');
    if (ch === '"' && !field.trim() && !closed) quoted = true;
    else field += ch;
  }
  if (quoted) throw new Error('第 ' + start + ' 行引号未闭合');
  return rows;
}

function tableRows(text: string, separator: string): Row[] {
  const rows = cells(text, separator);
  const header = rows[0]?.values.map(column) ?? [];
  const first = clean(rows[0]?.values[0] ?? '');
  const named = !datePattern.test(first) && !clockPattern.test(first)
    && (header.includes('teamA') || header.includes('teamB') || header.includes('pair') || header.includes('time'));
  if (named && new Set(header.filter(Boolean)).size !== header.filter(Boolean).length) throw new Error('表头有重复列');
  return rows.slice(named ? 1 : 0).map(({ line, values }) => {
    let keys = header;
    if (!named) {
      const dateFirst = datePattern.test(clean(values[0]));
      const offset = dateFirst ? 1 : 0;
      const combined = /\s+vs?\.?\s+|对阵|对战|.vs./i.test(values[offset + 1] ?? '');
      keys = [...(dateFirst ? ['date' as const] : []), 'time', ...(combined ? ['pair' as const] : ['teamA' as const, 'teamB' as const]),
        'bestOf', 'stage', 'note', 'score', 'status'];
    }
    if (values.length > keys.length) throw new Error('第 ' + line + ' 行列数过多');
    const data: Fields = {};
    keys.forEach((key, i) => { if (key && values[i]) data[key] = values[i]; });
    return { line, data };
  });
}

function noticeRows(text: string, fallback: string): Row[] {
  let date = fallback;
  let stage = '';
  let bestOf = '';
  const rows: Row[] = [];
  for (const [i, raw] of text.split('\n').entries()) {
    let rest = clean(raw).replace(/^(@全体成员|@所有人|[-*•]|第\s*[\d一二三四五六七八九十]+\s*场[:、]?|\d+[、)]|\d+\.\s+)/, '').trim();
    if (!rest) continue;
    const line = i + 1;
    const day = rest.match(datePattern);
    if (day) {
      try {
        date = parseDate(day[0], date);
      } catch {
        throw new Error('第 ' + line + ' 行日期无效，请核对年月日');
      }
      rest = rest.replace(day[0], ' ').replace(/[（(]?(?:星期|周)[一二三四五六日天][）)]?/, ' ');
    }
    const time = rest.match(clockPattern)?.[0];
    const mode = rest.match(modePattern)?.[0];
    const stageLabel = rest.match(/(?:[A-H]组)?(?:常规赛|小组赛|季后赛|瑞士轮|淘汰赛|半决赛|总决赛|决赛|八强赛|四强赛|第[一二三四五六七八九十\d]+轮)/)?.[0];
    if (time) rest = rest.replace(time, ' ');
    if (mode) rest = rest.replace(mode, ' ');
    if (stageLabel) rest = rest.replace(stageLabel, ' ');
    if (clockPattern.test(rest) || modePattern.test(rest) || datePattern.test(rest)) throw new Error('第 ' + line + ' 行有多个日期、时间或赛制，请拆行');
    rest = rest.replace(/(?:比赛时间|比赛日期|比赛通知|赛事通知|赛程安排|今日赛程|赛程通知|赛程|对阵双方|开赛时间|比赛对阵|赛制|时间|日期|阶段|对阵)\s*:|北京时间[:]?/g, ' ')
      .replace(/[【】[\](),，|｜]/g, ' ').replace(/^[\s:、]+|[\s:;。]+$/g, '').trim();
    if (!time && (!rest || /(?:赛程|通知|比赛安排|赛程安排|对阵表)$/.test(rest))) {
      if (stageLabel) stage = stageLabel;
      if (mode) bestOf = parseMode(mode);
      continue;
    }
    try {
      rows.push({ line, data: { ...pair(rest), date, time, bestOf: mode || bestOf, stage: stageLabel || stage } });
    } catch {
      throw new Error('第 ' + line + ' 行无法识别对阵，请检查分隔符或移除无关文字');
    }
  }
  return rows;
}

function rowsOf(source: string, date: string) {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const first = text.trimStart().split('\n')[0];
  if (/^(?:\{|\[\s*(?:\{|$|\]))/.test(first)) return jsonRows(text);
  if (first.includes('\t')) return tableRows(text, '\t');
  for (const sep of [',', '，', ';']) {
    const parts = first.split(sep);
    if (parts.length >= 3 || (parts.length === 2 && parts.some(s => column(s)))) return tableRows(text, sep);
  }
  return noticeRows(text, date);
}

function teamName(value: string) {
  return /^(?:待定|待补|TBD|未知|[?？-])$/i.test(value) ? '' : value;
}

export function parseSchedule(text: string, date: string, event: SeasonEvent, library: LibraryState): ScheduleInput[] {
  const rows = rowsOf(text, date);
  if (!rows.length) throw new Error('没有找到赛程');
  return rows.map(({ line, data }) => {
    try {
      if (data.pair && (data.teamA || data.teamB)) throw new Error('请只保留对阵列或左右队列');
      const fields = data.pair ? { ...data, ...pair(data.pair) } : data;
      if (!fields.teamA || !fields.teamB) throw new Error('缺少左右队名，未确定的队伍可填「待定」');
      const id = 'row-' + line;
      const match = emptyMatch(id, fields.date ? parseDate(fields.date, date) : date,
        fields.bestOf ? parseMode(fields.bestOf) : event.defaultMode, fields.stage || event.defaultStage);
      if (fields.time) match.time = parseClock(fields.time);
      if (fields.status) match.status = parseStatus(fields.status);
      if (fields.stage && fields.stage.length > 24) throw new Error('阶段不能超过 24 字');
      match.teamA = resolveTeam(teamName(fields.teamA), library, id + '-a');
      match.teamB = resolveTeam(teamName(fields.teamB), library, id + '-b');
      if (sameTeam(match.teamA, match.teamB)) throw new Error('同一场不能选择相同战队');
      if (fields.note) match.note = fields.note;
      if (fields.score) match.score = fields.score;
      return { line, match, fields };
    } catch (err) {
      throw new Error('第 ' + line + ' 行 ' + (err instanceof Error ? err.message : '格式错误'));
    }
  });
}
