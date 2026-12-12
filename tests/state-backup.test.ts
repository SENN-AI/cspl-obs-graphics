import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createCorruptStateBackup } from '../server/state-backup.mjs';

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('状态文件故障备份', () => {
  it('恢复默认状态前保留损坏文件的原始内容', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'cspl-state-backup-'));
    temporaryDirectories.push(directory);
    const statePath = path.join(directory, 'state.json');
    writeFileSync(statePath, '{broken json', 'utf8');

    const backupPath = createCorruptStateBackup(statePath, new Date('2026-07-20T07:00:00.000Z'));

    expect(backupPath).toBe(path.join(directory, 'state.corrupt-2026-07-20T07-00-00-000Z.json'));
    expect(readFileSync(backupPath!, 'utf8')).toBe('{broken json');
    expect(readFileSync(statePath, 'utf8')).toBe('{broken json');
  });

  it('首次启动没有状态文件时不创建故障备份', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'cspl-state-backup-'));
    temporaryDirectories.push(directory);

    expect(createCorruptStateBackup(path.join(directory, 'state.json'))).toBeNull();
  });
});
