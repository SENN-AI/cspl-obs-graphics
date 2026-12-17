import fs from 'node:fs';
import path from 'node:path';

/**
 * @param {Date} date
 * @returns {string}
 */
function timestampForFile(date) {
  return date.toISOString().replace(/[:.]/g, '-');
}

/**
 * @param {string} statePath
 * @param {Date} [now]
 * @returns {string | null}
 */
export function createCorruptStateBackup(statePath, now = new Date()) {
  if (!fs.existsSync(statePath)) return null;

  const parsed = path.parse(statePath);
  const extension = parsed.ext || '.json';
  const baseName = `${parsed.name}.corrupt-${timestampForFile(now)}`;
  let backupPath = path.join(parsed.dir, `${baseName}${extension}`);
  let suffix = 1;
  while (fs.existsSync(backupPath)) {
    backupPath = path.join(parsed.dir, `${baseName}-${suffix}${extension}`);
    suffix += 1;
  }

  fs.copyFileSync(statePath, backupPath, fs.constants.COPYFILE_EXCL);
  return backupPath;
}
