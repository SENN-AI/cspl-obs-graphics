import path from 'node:path'

type StartupEnvironment = {
  PORT?: string
  CSPL_INSTALL_ROOT?: string
  CSPL_ACCEPTANCE?: string
}
function inspectIsolation(env: StartupEnvironment, packaged: boolean) {
  const rawPort = env.PORT?.trim()
  const explicitPort = rawPort !== undefined && rawPort !== ''
  const port = explicitPort ? Number(rawPort) : 3190
  const validPort = Number.isInteger(port) && port > 0 && port <= 65535
  const root = env.CSPL_INSTALL_ROOT ?? ''
  const acceptance = env.CSPL_ACCEPTANCE === '1'
  const absoluteRoot = root.length > 0 && path.isAbsolute(root)
  const isolated = absoluteRoot && (!packaged || acceptance) && validPort && port !== 3190
    ? path.resolve(root)
    : undefined
  const guide = '请同时设置独立的绝对路径 CSPL_INSTALL_ROOT 和非 3190 端口 PORT，或改用 node senn dev 启动。'
  if (!validPort)
    return {
      port,
      isolated: undefined,
      error: '本机服务端口无效，请使用 1 到 65535 之间的整数。' + (absoluteRoot ? '' : guide),
    }
  if ((root || acceptance || (explicitPort && port !== 3190)) && !isolated) {
    if (explicitPort && port !== 3190 && !absoluteRoot)
      return {
        port,
        isolated: undefined,
        error: `仅设置非默认端口 PORT=${port} 不能隔离资料库，避免打开正式资料库。${guide}`,
      }
    return {
      port,
      isolated: undefined,
      error: '隔离启动需要独立的绝对资料路径和非默认端口，请检查开发或验收环境。',
    }
  }
  return { port, isolated, error: undefined }
}
export function resolveIsolation(
  env: StartupEnvironment,
  options: { packaged: boolean },
): { port: number; isolated?: string } {
  const result = inspectIsolation(env, options.packaged)
  if (result.error) throw Error(result.error)
  return { port: result.port, isolated: result.isolated }
}

export { inspectIsolation }
