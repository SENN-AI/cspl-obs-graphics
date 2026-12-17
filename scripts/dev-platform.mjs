export function npmCommand(platform) {
  return platform === 'win32' ? ['cmd.exe', '/d', '/c', 'npm.cmd'] : ['npm']
}

export function requireWindowsPack(platform, arch) {
  if (platform !== 'win32' || arch !== 'x64') throw Error('安装包仅支持在 Windows x64 构建。')
}
