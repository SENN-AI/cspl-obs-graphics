import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { io, type Socket } from 'socket.io-client';
import { createReadyState } from './fixtures.js';

let processHandle: ChildProcess;
let install: string;
let origin: string;
const sockets: Socket[] = [];
async function request(route: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${origin}${route}`, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}
beforeAll(async () => {
  install = await fs.mkdtemp(path.join(os.tmpdir(), 'cspl-product-api-'));
  const listener = net.createServer(); await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
  const port = (listener.address() as net.AddressInfo).port; await new Promise<void>((resolve) => listener.close(() => resolve()));
  origin = `http://127.0.0.1:${port}`;
  processHandle = spawn(process.execPath, ['server/index.mjs'], { env: { ...process.env, CSPL_TEST_LEGACY:'1', PORT: String(port), CSPL_INSTALL_ROOT: install }, windowsHide: true, stdio: 'pipe' });
  let logs = ''; processHandle.stderr?.on('data', (chunk) => { logs += chunk; });
  for (let i = 0; i < 100; i++) {
    try { if ((await request('/api/runtime')).status === 200) return; } catch { /* server is starting */ }
    if (processHandle.exitCode !== null) throw new Error(logs);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`隔离服务启动超时：${logs}`);
}, 15000);
afterAll(async () => {
  sockets.forEach((s) => s.close());
  if (processHandle && processHandle.exitCode === null) { await request('/api/service/stop', 'POST'); await new Promise<void>((resolve) => processHandle.once('exit', () => resolve())); }
  if (install) await fs.rm(install, { recursive: true, force: true, maxRetries: 4 });
});

describe.sequential('隔离服务产品接口', () => {
  it('仅接受本机同源的浏览器控制请求', async () => {
    const route = origin + '/api/live/hide';
    const denied = await fetch(route, { method: 'POST', headers: { Origin: 'https://example.invalid' } });
    expect(denied.status).toBe(403);
    const accepted = await fetch(route, { method: 'POST', headers: { Origin: origin } });
    expect(accepted.status).toBe(200);
  });
  it('启动在指定安装根目录，首次资料为空白一场，资料库可无 Logo 入库', async () => {
    const initial = (await request('/api/state')).body;
    expect(initial.draft.todayMatchCount).toBe(1); expect(initial.draft.todayMatches[0].time).toBe('');
    expect(JSON.parse(await fs.readFile(path.join(install, 'data/state.json'), 'utf8')).draft.todayMatchCount).toBe(1);
    expect((await request('/api/library/teams', 'POST', { name: 'Alpha' })).status).toBe(201);
    expect((await request('/api/library/teams', 'POST', { name: ' alpha ' })).status).toBe(422);
  });
  it('无效草稿不能发布，但可独立隐藏且不修改草稿', async () => {
    const draft = createReadyState().draft; draft.template = 'matchup'; draft.match.time = '';
    await request('/api/state/draft', 'PUT', draft);
    const failed = await request('/api/publish', 'POST', { show: true });
    expect(failed.status).toBe(422); expect(failed.body.issues[0].path).toBe('match.time');
    expect((await request('/api/live/hide', 'POST')).body.visible).toBe(false);
    expect((await request('/api/state')).body.draft.match.time).toBe('');
  });
  it('素材确认绑定当前内容，不能绕过修改后的检查或硬错误', async () => {
    const draft = createReadyState().draft; draft.template = 'matchup'; await request('/api/state/draft', 'PUT', draft);
    const checked = (await request('/api/readiness?template=matchup')).body;
    expect(checked.valid).toBe(true); expect(checked.warnings).toHaveLength(2);
    expect((await request('/api/publish', 'POST', { show: true })).status).toBe(409);
    draft.match.time = '22:00'; await request('/api/state/draft', 'PUT', draft);
    expect((await request('/api/publish', 'POST', { show: true, warningToken: checked.warningToken })).status).toBe(409);
    const latest = (await request('/api/readiness')).body;
    expect((await request('/api/publish', 'POST', { show: true, warningToken: latest.warningToken })).body.visible).toBe(true);
  });
  it('晚到的上屏请求不能覆盖已经发出的隐藏命令，倒计时和草稿不受影响', async () => {
    const epoch = (await request('/api/runtime')).body.visibilityEpoch;
    const countdown = (await request('/api/holding/countdown/start', 'POST', { seconds: 30 })).body;
    await request('/api/live/hide', 'POST');
    const checked = (await request('/api/readiness')).body;
    const late = await request('/api/publish', 'POST', { show: true, visibilityEpoch: epoch, warningToken: checked.warningToken });
    expect(late.body.visible).toBe(false);
    const after = (await request('/api/state')).body;
    expect(after.holdingCountdown.endsAt).toBe(countdown.endsAt);
    await request('/api/live/show', 'POST', { visibilityEpoch: (await request('/api/runtime')).body.visibilityEpoch });
    const first = (await request('/api/state')).body.live.revision;
    await request('/api/live/show', 'POST'); expect((await request('/api/state')).body.live.revision).toBe(first);
    const beforeRestore = (await request('/api/state')).body;
    expect((await request('/api/live/restore', 'POST', { expectedPreviousRevision: -1 })).status).toBe(409);
    expect((await request('/api/state')).body.live).toEqual(beforeRestore.live);
    await request('/api/live/restore', 'POST'); expect((await request('/api/state')).body.holdingCountdown.endsAt).toBe(countdown.endsAt);
  });
  it('素材确认只能使用一次，重新显示已有 BP 保留进度，重播才开启新流程', async () => {
    const draft = createReadyState().draft; draft.template = 'bp';
    await request('/api/state/draft', 'PUT', draft);
    const checked = (await request('/api/readiness')).body;
    const published = (await request('/api/publish', 'POST', { show: true, warningToken: checked.warningToken })).body;
    expect(published.bpPlayback.playing).toBe(true);
    expect((await request('/api/publish', 'POST', { show: true, warningToken: checked.warningToken })).status).toBe(409);
    await request('/api/live/hide', 'POST');
    const shown = (await request('/api/live/show', 'POST')).body;
    expect(shown.bpPlayback.runId).toBe(published.bpPlayback.runId); expect(shown.bpPlayback.playing).toBe(false);
    expect(shown.bpPlayback.audioSuppressed).toBe(true);
    const replay = (await request('/api/bp/replay', 'POST')).body;
    expect(replay.bpPlayback.runId).toBe(published.bpPlayback.runId + 1); expect(replay.bpPlayback.playing).toBe(true);
    await request('/api/live/hide', 'POST');
  });
  it('只统计真实输出角色，预览和 PNG 导出角色不计入', async () => {
    const connect = (role: string) => new Promise<Socket>((resolve) => { const socket = io(origin, { transports: ['websocket'], auth: { role } }); sockets.push(socket); socket.once('connect', () => resolve(socket)); });
    await connect('control'); await connect('capture'); const output = await connect('output');
    expect((await request('/api/runtime')).body.outputClients).toBe(1);
    output.close(); await new Promise((resolve) => setTimeout(resolve, 60));
    expect((await request('/api/runtime')).body.outputClients).toBe(0);
  });
  it('持久化人工引导确认但不改变草稿与播出内容', async () => {
    const before = (await request('/api/state')).body;
    await request('/api/onboarding', 'PUT', { pictureConfirmed: true, skipped: true });
    const after = (await request('/api/state')).body;
    expect(after.onboarding.pictureConfirmedAt).toMatch(/^\d{4}-/);
    expect(after.draft).toEqual(before.draft); expect(after.live).toEqual(before.live);
    expect((await request('/api/exports/not-a-png')).status).toBe(404);
  });
  it('两类提示音上传后均支持快捷随机播放与停止', async () => {
    const wav = Buffer.alloc(16044); wav.write('RIFF'); wav.writeUInt32LE(16036, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(16000, 40);
    for (const cue of ['pause', 'victory']) {
      const form = new FormData(); form.append('track', new Blob([wav], { type: 'audio/wav' }), `${cue}.wav`);
      expect((await fetch(`${origin}/api/audio-cues/${cue}/tracks`, { method: 'POST', body: form })).status).toBe(201);
      const playback = await request(`/api/audio-cues/${cue}/play`, 'POST', { random: true });
      expect(playback.status).toBe(200); expect(playback.body.audioCues.playback).toMatchObject({ status: 'playing', cue });
      expect((await request('/api/audio-cues/stop', 'POST')).body.audioCues.playback.status).toBe('stopping');
    }
  });
});
