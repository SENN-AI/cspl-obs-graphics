import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'

// OS profile names and interface IDs stay within the utility process. No polling child survives stdin EOF.
/**
 * @typedef {import('node:child_process').ChildProcessByStdio<
 *   import('node:stream').Writable,
 *   import('node:stream').Readable,
 *   null
 * >} ProfileChild
 */

const command = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
while ($null -ne [Console]::ReadLine()) {
  if ($env:SENN_TEST_PROFILE) {
    $id = [IO.File]::ReadAllText($env:SENN_TEST_PROFILE)
    if ($id -eq 'delayed') { Start-Sleep -Seconds 5 }
    $profiles = @(@{InterfaceAlias='lab'; Name=$id; InstanceID='lab'})
  } else {
    $profiles = @(Get-CimInstance -Namespace root/StandardCimv2 -ClassName MSFT_NetConnectionProfile |
      Select-Object InterfaceAlias, Name, InstanceID, NetworkCategory)
  }
  [Console]::WriteLine((ConvertTo-Json -Compress -InputObject $profiles))
}
`

/**
 * @param {() => void} notify
 * @param {string | undefined} [lab]
 * @returns {{
 *   read: (poll?: boolean) => Map<string, string> | undefined
 *   stop: () => void
 *   pending: () => boolean
 * }}
 */
export function networkProfiles(notify, lab) {
  const { SystemRoot, TEMP, TMP, ProgramFiles, ProgramData, USERPROFILE } = process.env
  const exe = resolve(/** @type {string} */ (SystemRoot), 'System32/WindowsPowerShell/v1.0/powershell.exe')
  /** @type {ProfileChild | undefined} */
  let child
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let deadline
  let started = 0
  /** @type {Map<string, string> | undefined} */
  let profiles
  let pending = false
  function stop() {
    clearTimeout(deadline)
    if (child) child.kill()
    child = profiles = undefined
    pending = false
  }
  function start() {
    started = Date.now()
    const current = spawn(exe, ['-NoProfile', '-NonInteractive', '-Command', command], {
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
      cwd: /** @type {string} */ (SystemRoot),
      env: {
        SystemRoot,
        TEMP,
        TMP,
        ProgramFiles,
        ProgramData,
        USERPROFILE,
        ...(lab && { SENN_TEST_PROFILE: resolve(lab, 'profile-id') }),
      },
    })
    child = /** @type {ProfileChild} */ (current)
    function failure() {
      if (current !== child) return
      stop()
      notify()
    }
    current.on('error', failure)
    current.stdin.on('error', failure)
    current.on('exit', failure)
    createInterface({ input: current.stdout }).on('line', (line) => {
      if (current !== child) return
      try {
        /** @type {Array<{ Name?: string, InstanceID?: string, InterfaceAlias: string }>} */
        const rows = JSON.parse(line)
        profiles = new Map(
          rows.filter((p) => p.Name && p.InstanceID).map((p) => /** @type {[string, string]} */ ([p.InterfaceAlias, JSON.stringify(p)])),
        )
        clearTimeout(deadline)
        pending = false
      } catch {
        return failure()
      }
      notify()
    })
  }
  /** @param {boolean} [poll] @returns {Map<string, string> | undefined} */
  function read(poll) {
    if (!poll) return profiles
    if (!child && Date.now() - started > 8000) start()
    if (child && !pending) {
      pending = true
      deadline = setTimeout(
        () => {
          stop()
          notify()
        },
        profiles ? 1500 : 8000,
      )
      child.stdin.write('\n')
    }
    return profiles
  }
  return { read, stop, pending: () => pending && !profiles }
}
