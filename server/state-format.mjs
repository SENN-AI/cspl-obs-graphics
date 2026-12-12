export function readState(text) {
  const data=JSON.parse(text.replace(/^\uFEFF/,''))
  if(!data?.draft?.match||!data.live?.match||!Array.isArray(data.draft.todayMatches))throw Error('资料结构异常，请从备份恢复')
  if(data.schema!==undefined&&data.schema!==1)throw Error('资料版本不支持')
  if(!data.studio && data.schema===undefined)return data
  const book=data.studio?.book
  if(data.schema!==1||!Array.isArray(book?.events)||!book.events.some(e=>e.id===book.activeId)
    ||!Number.isSafeInteger(data.studioRevision)||!data.history||!data.studio.library?.teams||!data.studio.library?.maps
    ||book.events.some(e=>!Array.isArray(e.matches)||!e.profile?.media||!e.profile?.brand||!Array.isArray(e.mapIds)))throw Error('资料版本或赛事结构无效')
  return data
}
export function mediaPath(path){
  return /^\/(videos\/)?[^/\\]+\.(png|jpe?g|webp|mp3|wav|ogg|mp4|webm)$/i.test(path)
}
