/**
 * @param {Record<string, any> | null | undefined} saved
 * @param {Record<string, any>} fallback
 * @returns {Record<string, any>}
 */
export function mergeBpSideChoices(saved, fallback) {
  const source = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  return { ...fallback, ...source };
}

/**
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeUploadFilename(value) {
  const original = String(value || '').trim();
  if (!original || !/[^\x00-\x7F]/.test(original)) return original;
  const decoded = Buffer.from(original, 'latin1').toString('utf8');
  return decoded.includes('\uFFFD') ? original : decoded;
}

/**
 * @param {{ videos?: unknown, videoAudioEnabled?: unknown, [key: string]: unknown } | null | undefined} holding
 * @param {{ maxVideos?: number, maxBytes?: number }} [options]
 * @returns {{
 *   videos: Array<{
 *     id: string
 *     name: string
 *     url: string
 *     mimeType: 'video/mp4' | 'video/webm'
 *     sizeBytes: number
 *     visible: boolean
 *     muted: boolean
 *   }>
 *   videoAudioEnabled: boolean
 * }}
 */
export function normalizeHoldingVideoSettings(holding, { maxVideos = 20, maxBytes = 1024 * 1024 * 1024 } = {}) {
  const videos = Array.isArray(holding?.videos)
    ? holding.videos.slice(0, maxVideos).map((video) => ({
        id: String(video?.id || '').trim(),
        name: normalizeUploadFilename(video?.name),
        url: String(video?.url || '').trim(),
        mimeType: /** @type {'video/mp4' | 'video/webm'} */ (video?.mimeType === 'video/webm' ? 'video/webm' : 'video/mp4'),
        sizeBytes: Math.round(Number(video?.sizeBytes) || 0),
        visible: video?.visible !== false,
        muted: video?.muted === true,
      })).filter((video) => video.id
        && video.name
        && video.url.startsWith('/assets/videos/')
        && video.sizeBytes >= 1
        && video.sizeBytes <= maxBytes)
    : [];

  return {
    videos,
    videoAudioEnabled: typeof holding?.videoAudioEnabled === 'boolean' ? holding.videoAudioEnabled : true,
  };
}
