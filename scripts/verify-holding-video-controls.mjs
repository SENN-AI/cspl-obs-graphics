export async function verifyHoldingVideo(baseUrl, page) {
  async function readJson(response, label) {
    const payload = await response.json();
    if (!response.ok) throw new Error(`${label}：${payload?.error || response.status}`);
    return payload;
  }

  const state = await readJson(await fetch(`${baseUrl}/api/state`), '读取临时状态失败');
  const draft = structuredClone(state.draft);
  draft.template = 'holding';
  draft.holding.videoAudioEnabled = true;
  draft.holding.videos = [
    {
      id: 'holding-video-verify-a',
      name: '验收视频 A.mp4',
      url: '/assets/videos/holding-video-verify-a.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 1,
      visible: true,
      muted: false,
    },
    {
      id: 'holding-video-verify-b',
      name: '验收视频 B.webm',
      url: '/assets/videos/holding-video-verify-b.webm',
      mimeType: 'video/webm',
      sizeBytes: 1,
      visible: true,
      muted: false,
    },
  ];
  await readJson(await fetch(`${baseUrl}/api/state/draft`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(draft),
  }), '写入挂机视频验收草稿失败');

  await page.goto(`${baseUrl}/control#templates`, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: '视频轮播', exact: true }).click();
  await page.locator('.holding-video-editor').filter({ hasText: '验收视频 A.mp4' }).waitFor({ state: 'visible' });

  await page.getByRole('button', { name: '隐藏并静音 验收视频 A.mp4', exact: true }).click();
  await page.waitForFunction(async () => {
    const current = await fetch('/api/state').then((response) => response.json());
    const video = current.draft.holding.videos.find((item) => item.id === 'holding-video-verify-a');
    return video?.visible === false && video?.muted === true;
  });

  await page.getByRole('button', { name: '一键静音所有视频', exact: true }).click();
  await page.waitForFunction(async () => {
    const current = await fetch('/api/state').then((response) => response.json());
    return current.draft.holding.videoAudioEnabled === false;
  });

  await page.getByRole('button', { name: '显示并恢复声音 验收视频 A.mp4', exact: true }).click();
  await page.waitForFunction(async () => {
    const current = await fetch('/api/state').then((response) => response.json());
    const video = current.draft.holding.videos.find((item) => item.id === 'holding-video-verify-a');
    return video?.visible === true && video?.muted === false && current.draft.holding.videoAudioEnabled === false;
  });

  console.log('[CSPL] 挂机视频控制验收通过：单条隐藏会静音，恢复显示会恢复单条声音，一键静音会关闭全局 OBS 视频声音。');
}
