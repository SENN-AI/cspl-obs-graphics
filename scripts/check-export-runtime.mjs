import { getExportRuntimeStatus } from '../server/export-runtime.mjs';

const status = await getExportRuntimeStatus();
const output = status.executablePath ? `${status.message}：${status.executablePath}` : status.message;

if (status.ready) {
  console.log(output);
} else {
  console.error(output);
  process.exitCode = 1;
}
