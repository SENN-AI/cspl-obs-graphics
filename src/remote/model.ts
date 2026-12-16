export type Fixture = { a: string; b: string; date: string; time: string; bo: string }
export const pair = (item: Fixture) => item.a + ' vs ' + item.b
export const detail = (item: Fixture) => [item.date, item.time, item.bo].filter(Boolean).join('　/　')
export const titles = {
  matchup: '本场对阵',
  bp: '地图 BP',
  game: '进入比赛',
  break: '中场计时',
  pause: '暂停曲',
  victory: '胜利曲',
}
export type Button = keyof typeof titles
export type Slot = { fixture: Fixture; actions: Button[]; cues: Button[]; scope: string; notes: string[] }
