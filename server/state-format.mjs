export function readState(text) {
  const data = JSON.parse(text.replace(/^\uFEFF/, ''))
  if (!data?.draft?.match || !data.live?.match || !Array.isArray(data.draft.todayMatches))
    throw Error('资料结构异常，请从备份恢复')
  if (data.schema !== undefined && data.schema !== 1) throw Error('资料版本不支持')
  if (!data.studio && data.schema === undefined) return data
  const book = data.studio?.book
  if (
    data.schema !== 1 ||
    !Array.isArray(book?.events) ||
    !book.events.some((e) => e.id === book.activeId) ||
    !Number.isSafeInteger(data.studioRevision) ||
    !data.history ||
    !data.studio.library?.teams ||
    !data.studio.library?.maps ||
    book.events.some(
      (e) => !Array.isArray(e.matches) || !e.profile?.media || !e.profile?.brand || !Array.isArray(e.mapIds),
    )
  )
    throw Error('资料版本或赛事结构无效')
  for (const event of book.events) {
    const { holding, media, actions, pins } = event.profile
    if (
      !Array.isArray(holding?.matches) ||
      holding.matches.length !== 4 ||
      !Array.isArray(holding.sponsors) ||
      !Array.isArray(holding.announcements) ||
      !Array.isArray(media.videos) ||
      !media.channels ||
      !media.playlists ||
      !Array.isArray(actions) ||
      !Array.isArray(pins)
    )
      throw Error('赛事包装或素材设置缺失')
  }
  if (
    !data.studio.obs ||
    !Array.isArray(data.studio.catalog) ||
    !data.studio.library.maps.every((m) => typeof m?.id === 'string')
  )
    throw Error('赛事资料库损坏')
  return data
}
export function mediaPath(path) {
  return /^\/(videos\/)?[^/\\]+\.(png|jpe?g|webp|mp3|wav|ogg|mp4|webm)$/i.test(path)
}
