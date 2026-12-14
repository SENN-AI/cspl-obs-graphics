import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { verifyDraftSave } from './verify-draft-save.mjs';
import { verifyBpImport } from './verify-bp-import.mjs';
import { verifyHoldingVideo } from './verify-holding-video-controls.mjs';

const root = await mkdtemp(path.join(os.tmpdir(), 'cspl-source-'));
const listener = net.createServer();
listener.listen(0, '127.0.0.1');
await once(listener, 'listening');
const { port } = listener.address();
listener.close();
await once(listener, 'close');
const base = 'http://127.0.0.1:' + port;
const pkg = JSON.parse(await readFile('package.json', 'utf8'));
let server;
let browser;

async function api(route, body) {
  const response = await fetch(base + '/api/' + route, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await response.json();
  assert.ok(response.ok, route + ' ' + JSON.stringify(data.errors || data.error));
  return data;
}

async function start(install) {
  server = spawn(process.execPath, ['server/index.mjs'], {
    env: { ...process.env, CSPL_TEST_LEGACY:'1', CSPL_INSTALL_ROOT: install, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true,
  });
  const child = server;
  await new Promise((resolve, reject) => {
    const deadline = setTimeout(() => reject(new Error('Service startup timeout')), 15000);
    child.once('error', reject);
    child.once('exit', () => { clearTimeout(deadline); reject(new Error('Service exited before listening')); });
    child.stdout.on('data', (chunk) => {
      if (chunk.toString().includes(base + '/control')) { clearTimeout(deadline); resolve(); }
    });
  });
  const runtime = await api('runtime');
  assert.equal(runtime.version, pkg.version);
  assert.equal(runtime.export.ready, true);
  assert.notEqual(runtime.buildId, 'development');
}

async function stop() {
  if (!server || server.exitCode !== null || server.signalCode) return;
  const closed = once(server, 'exit');
  const timeout = setTimeout(() => server.kill(), 6000);
  try {
    await api('service/stop', {});
    const [code] = await closed;
    assert.equal(code, 0);
  } finally {
    clearTimeout(timeout);
  }
}

async function verifyMigration() {
  const install = path.join(root, 'legacy');
  const stateFile = path.join(install, 'data/state.json');
  const asset = path.join(install, 'data/assets/keep.txt');
  const image = path.join(install, 'exports/keep.png');
  await mkdir(path.dirname(asset), { recursive: true });
  await mkdir(path.dirname(image), { recursive: true });
  await copyFile('tests/fixtures/legacy-state.json', stateFile);
  await writeFile(asset, 'asset');
  await writeFile(image, 'export');
  const before = await readFile(stateFile);
  await start(install);
  const state = await api('state');
  assert.equal(state.draft.todayMatchCount, 4);
  assert.equal(state.live.visible, false);
  assert.deepEqual(await readFile(stateFile), before);
  await stop();
  assert.equal(await readFile(asset, 'utf8'), 'asset');
  assert.equal(await readFile(image, 'utf8'), 'export');
  console.log('PASS 旧资料迁移、启动时隐藏、保留素材与导出');
}

async function verifyPreparation(page) {
  await page.goto(base + '/control');
  await page.locator('#setup-step-1').waitFor();
  assert.equal(new URL(page.url()).hash, '#prepare');
  assert.equal(await page.locator('.setup-workspace .setup-card:visible').count(), 1);
  assert.ok(await page.getByRole('button', { name: /下一步：填写赛程/ }).isDisabled());
  await page.locator('.setup-progress button').last().click();
  assert.ok(await page.getByRole('button', { name: '完成准备，进入直播台' }).isDisabled());
  await page.getByRole('button', { name: '设置与帮助' }).click();
  assert.equal(await page.locator('details[open]').count(), 0);
  assert.match(await page.locator('.help-topics').textContent(), /npm run setup/);
  await page.getByRole('button', { name: '开播准备', exact: true }).click();
  for (const name of ['Alpha', 'Bravo']) {
    await page.getByLabel('新战队名称').fill(name);
    await page.getByRole('button', { name: '保存战队名称', exact: true }).click();
    await page.locator('.prepared-team-list').getByText(name).waitFor();
  }
  await page.getByRole('button', { name: /下一步：填写赛程/ }).click();
  const field = (key) => page.locator('[data-field="todayMatches.0.' + key + '"]');
  await field('time').fill('20:30');
  await field('teamA').selectOption({ label: 'Alpha' });
  await field('teamB').selectOption({ label: 'Bravo' });
  await page.getByRole('button', { name: /下一步：接入 OBS/ }).click();
  await page.getByRole('button', { name: /下一步：检查画面/ }).click();
  await page.getByRole('button', { name: /进入直播台上屏/ }).click();
  await page.locator('.current-match-strip').getByText(/Alpha/).waitFor();
  assert.equal((await api('state')).onboarding.pictureConfirmedAt, null);
  console.log('PASS 首次准备、离线帮助、赛程带入本场');
}

async function verifyLive(page, install) {
  const output = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await output.goto(base + '/render/live');
  const publish = page.getByRole('button', { name: '同步并显示', exact: true });
  await publish.click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  await dialog.getByRole('button').last().focus();
  await page.keyboard.press('Tab');
  assert.ok(await dialog.getByRole('button').first().evaluate((el) => el === document.activeElement));
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal((await api('state')).live.visible, false);
  await publish.click();
  await dialog.getByRole('button', { name: '仍然上屏' }).click();
  await output.locator('.matchup-screen').getByText(/Alpha/i).first().waitFor();
  assert.equal((await api('runtime')).outputClients, 1);
  const image = await api('export/png', { mode: 'live' });
  const bytes = Buffer.from(await (await fetch(base + image.downloadUrl)).arrayBuffer());
  assert.equal(bytes.readUInt32BE(16), 1920);
  assert.equal(bytes.readUInt32BE(20), 1080);
  assert.ok(bytes.length > 10000);
  assert.deepEqual(bytes, await readFile(image.filePath));
  assert.equal((await api('runtime')).outputClients, 1);
  const countdown = await api('holding/countdown/start', { seconds: 300 });
  await verifyDraftSave(page, () => page.locator('[data-field="match.time"]').fill('21:45'),
    draft => draft.match.time === '21:45');
  assert.equal(JSON.parse(await readFile(path.join(install, 'data/state.json'), 'utf8')).draft.match.time, '21:45');
  assert.equal((await api('state')).live.match.time, '20:30');
  await page.locator('.global-hide').click();
  await page.getByText('输出已隐藏', { exact: true }).waitFor();
  assert.equal((await api('state')).holdingCountdown.endsAt, countdown.endsAt);
  await output.close();
  console.log('PASS 素材确认、键盘交互、独立草稿与上屏、倒计时、PNG 及下载');
}

async function verifyCues(page) {
  const wav = Buffer.alloc(16044);
  wav.write('RIFF'); wav.writeUInt32LE(16036, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(16000, 40);
  for (const [cue, label] of [['pause', '播放暂停音频'], ['victory', '播放胜利音频']]) {
    const form = new FormData();
    form.append('track', new Blob([wav], { type: 'audio/wav' }), cue + '.wav');
    const res = await fetch(base + '/api/audio-cues/' + cue + '/tracks', { method: 'POST', body: form });
    assert.equal(res.status, 201);
    const response = page.waitForResponse(base + '/api/audio-cues/' + cue + '/play');
    await page.getByRole('button', { name: label, exact: true }).click();
    const play = await response;
    assert.equal(play.request().postDataJSON().random, true);
    assert.equal((await play.json()).audioCues.playback.cue, cue);
    await api('audio-cues/stop', {});
  }
  console.log('PASS 真实上传与两类快捷播放');
}

async function verifyReconnect(page, install, manual) {
  const time = page.locator('[data-field="match.time"]');
  const closed = once(server, 'exit');
  const input = manual ? '22:35' : '22:30';
  await time.fill(input);
  server.kill();
  await closed;
  await page.locator('.connection-banner').waitFor();
  assert.equal(await time.inputValue(), input);
  const stored = JSON.parse(await readFile(path.join(install, 'data/state.json'), 'utf8'));
  assert.equal(stored.draft.match.time, '21:45');
  if (manual) {
    const retry = page.getByRole('button', { name: '重试连接' });
    await retry.click();
    await retry.click();
    assert.equal(await time.inputValue(), input);
  }
  await start(install);
  const conflict = page.getByRole('dialog', { name: '重连后发现两份不同草稿' });
  await conflict.waitFor();
  assert.equal(await page.locator('.connection-banner').count(), 0);
  assert.equal(await page.getByRole('dialog').count(), 1);
  assert.equal(await time.inputValue(), input);
  await page.keyboard.press('Escape');
  assert.ok(await conflict.isVisible());
  const before = (await api('state')).live;
  if (manual) {
    const saved = page.waitForResponse(response => response.url() === base + '/api/state/draft' && response.request().method() === 'PUT');
    await conflict.getByRole('button', { name: '重试本地内容' }).click();
    const response = await saved;
    assert.equal(response.status(), 200);
    assert.equal((await response.json()).match.time, input);
    assert.equal(JSON.parse(await readFile(path.join(install, 'data/state.json'), 'utf8')).draft.match.time, input);
  } else {
    await conflict.getByRole('button', { name: '载入服务端内容' }).click();
  }
  await conflict.waitFor({ state: 'hidden' });
  assert.equal(await time.inputValue(), manual ? input : '21:45');
  assert.equal((await api('state')).draft.match.time, manual ? input : '21:45');
  assert.deepEqual((await api('state')).live, before);
  console.log('PASS 断线保留编辑、重连冲突与恢复', manual ? '重复重试与保留本地' : '自动恢复与载入服务端');
}

try {
  await verifyMigration();
  const install = path.join(root, 'fresh');
  await start(install);
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(12000);
  await verifyPreparation(page);
  await verifyLive(page, install);
  await verifyCues(page);
  await verifyReconnect(page, install, false);
  await verifyReconnect(page, install, true);
  await page.close();
  await stop();
  await start(path.join(root, 'editors'));
  for (const verify of [verifyBpImport, verifyHoldingVideo]) {
    const editor = await browser.newPage();
    editor.setDefaultTimeout(12000);
    await verify(base, editor);
    await editor.close();
  }
  await stop();
} finally {
  await browser?.close();
  if (server && server.exitCode === null && !server.signalCode) {
    const closed = once(server, 'exit');
    server.kill();
    await closed;
  }
  await rm(root, { recursive: true, force: true, maxRetries: 4 });
}
