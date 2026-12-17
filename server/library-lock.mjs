import net from 'node:net';
import path from 'node:path';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';

export async function lockLibrary(resolvedDataDir, installRoot) {
// A relocated library and a lab profile can have different Electron locks and ports.
const libraryKey = createHash('sha256')
  .update(process.platform === 'win32' ? resolvedDataDir.toLowerCase() : resolvedDataDir)
  .digest('hex');
let libraryLock = null;
let libraryLockPath = null;
function releaseLibraryLockSync() {
  const lock = libraryLock;
  libraryLock = null;
  if (lock) {
    try {
      lock.close();
    } catch {
      // The lock is already being torn down by process exit.
    }
  }
  if (!libraryLockPath) return;
  const target = libraryLockPath;
  libraryLockPath = null;
  try {
    fs.unlinkSync(target);
  } catch (error) {
    if (error?.code !== 'ENOENT') console.error('资料库锁文件清理失败：' + target);
  }
}
function listenLibraryLock(server, options) {
  return new Promise((resolve, reject) => {
    const ready = () => {
      server.off('error', failed);
      resolve();
    };
    const failed = (error) => {
      server.off('listening', ready);
      reject(error);
    };
    server.once('error', failed);
    server.once('listening', ready);
    server.listen(options);
  });
}
function libraryLockAlive(socketPath) {
  return new Promise((resolve) => {
    const socket = net.connect({ path: socketPath });
    let settled = false;
    const finish = (alive) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(alive);
    };
    socket.setTimeout(1000, () => finish(true));
    socket.once('connect', () => finish(true));
    socket.once('error', (error) => {
      finish(error?.code === 'ECONNREFUSED' || error?.code === 'ENOENT' ? false : true);
    });
  });
}
async function acquireLibraryLock() {
  const socketPath = process.platform === 'win32'
    ? null
    : path.join(tmpdir(), 'senn-library-' + libraryKey.slice(0, 32) + '.sock');
  const options = socketPath
    ? { path: socketPath }
    : { path: '\\\\.\\pipe\\senn-library-' + libraryKey, exclusive: true };
  for (let attempt = 0; attempt < 4; attempt++) {
    const lock = net.createServer(socket => socket.destroy());
    try {
      await listenLibraryLock(lock, options);
      return { lock, socketPath };
    } catch (error) {
      if (error?.code !== 'EADDRINUSE') throw error;
      if (!socketPath || await libraryLockAlive(socketPath))
        throw Error('同一资料库目录已被另一个 SENN Studio 服务占用，请先关闭该实例：' + installRoot, { cause: error });
      try {
        fs.unlinkSync(socketPath);
      } catch (cleanupError) {
        if (cleanupError?.code !== 'ENOENT') throw cleanupError;
      }
    }
  }
  throw Error('无法获取资料库独占锁，请关闭占用同一资料库的其他服务后重试：' + installRoot);
}
const acquiredLibraryLock = await acquireLibraryLock();
libraryLock = acquiredLibraryLock.lock;
libraryLockPath = acquiredLibraryLock.socketPath;
process.once('exit', releaseLibraryLockSync);
if (process.platform !== 'win32') {
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      releaseLibraryLockSync();
      process.kill(process.pid, signal);
    });
  }
}
}
