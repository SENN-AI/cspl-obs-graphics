import assert from 'node:assert/strict';

// A Promise itself is truthy in waitForFunction. Check the actual write and a fresh read instead.
export async function verifyDraftSave(page, change, matches) {
  const stateUrl = new URL('/api/state', page.url()).href;
  const [response] = await Promise.all([
    page.waitForResponse(res => res.url() === stateUrl + '/draft' && res.request().method() === 'PUT'
      && matches(res.request().postDataJSON())),
    change(),
  ]);
  assert.equal(response.status(), 200);
  assert.ok(matches(await response.json()), '保存响应与本次编辑不符');
  const check = await page.request.get(stateUrl);
  assert.equal(check.status(), 200);
  const state = await check.json();
  assert.ok(matches(state.draft), '服务端未保留本次编辑');
  return state;
}
