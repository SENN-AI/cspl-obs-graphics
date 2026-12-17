import assert from 'node:assert/strict';
import { verifyDraftSave } from './verify-draft-save.mjs';

export async function verifyBpImport(baseUrl, page) {
  const bpText = `KAG ban Province
  TEAM CGA ban Rust
  KAG pick Hanami
  TEAM CGA pick Hanami side CT
  TEAM CGA pick Sandstone
  KAG pick Sandstone side T
  KAG ban Breeze
  TEAM CGA ban Dune
  Prison Left
  KAG pick Prison side CT`;

  const compactBo1Text = `1Max ban Prison
  XvN ban Hanami
  1Max ban Breeze
  XvN ban Rust
  1Max ban Sandstone
  XvN ban Province
  1Max pick side CT`;
  const expectedMaps = ['Province', 'Rust', 'Hanami', 'Sandstone', 'Breeze', 'Dune', 'Prison'];
  const expectedCompactMaps = ['Prison', 'Hanami', 'Breeze', 'Rust', 'Sandstone', 'Province', 'Dune'];

  async function readJson(response, label) {
    const payload = await response.json();
    if (!response.ok) throw new Error(`${label}：${payload?.error || response.status}`);
    return payload;
  }

  async function addTeam(name, color) {
    const logo = `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64'%3E%3Crect width='64' height='64' fill='${encodeURIComponent(color)}'/%3E%3C/svg%3E`;
    const state = await readJson(await fetch(`${baseUrl}/api/library/teams`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, logo }),
    }), `新增验收战队 ${name} 失败`);
    return state.library.teams.find((team) => team.name === name);
  }

  const team1 = await addTeam('KAG', '#ff5a00');
  const team2 = await addTeam('TEAM CGA', '#f2f2f0');
  if (!team1 || !team2) throw new Error('验收战队没有写入临时资料库。');

  await page.goto(`${baseUrl}/control#templates`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /地图 BP/ }).click();
  await page.getByRole('tab', { name: '文本导入', exact: true }).click();
  await page.locator('textarea.bp-import').fill(bpText);
  const apply = () => page.getByRole('button', { name: '导入队伍、地图与阵营', exact: true }).click();
  await verifyDraftSave(page, apply, draft =>
    draft.match.teamA.libraryId === team1.id
    && draft.match.teamB.libraryId === team2.id
    && draft.match.bestOf === 'BO3'
    && draft.bp.maps.map(map => map.name).join('|') === expectedMaps.join('|')
    && draft.bp.sideChoices.map3 === 'CT'
    && draft.bp.sideChoices.map4 === 'T'
    && draft.bp.sideChoices.map7 === 'CT');
  await page.locator('.toast').filter({ hasText: '已自动填写 KAG 对阵 TEAM CGA' }).waitFor({ state: 'visible' });

  await page.getByRole('tab', { name: '文本导入', exact: true }).click();
  await page.locator('textarea.bp-import').fill(compactBo1Text);
  const compact = await verifyDraftSave(page, apply, draft =>
    draft.match.teamA.name === '1Max'
    && draft.match.teamB.name === 'XvN'
    && !draft.match.teamA.libraryId
    && !draft.match.teamB.libraryId
    && draft.match.bestOf === 'BO1'
    && draft.bp.maps.map(map => map.name).join('|') === expectedCompactMaps.join('|')
    && draft.bp.sideChoices.map7 === 'CT');
  assert.equal(compact.library.teams.length, 2);
  await page.locator('.toast').filter({ hasText: '已自动填写 1Max 对阵 XvN' }).waitFor({ state: 'visible' });

  console.log('[CSPL] BP 导入验收通过：资料库战队可自动选择，未入库战队可自然识别且不会写入资料库。');
}
