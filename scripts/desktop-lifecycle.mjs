import { inspect } from 'node:util'

// A test and its teardown can fail independently, including rejection without an Error object.
export async function cleanupOnFailure(operation, cleanup) {
  try {
    await operation()
  } catch (first) {
    try {
      await cleanup()
    } catch (last) {
      throw new AggregateError([first, last], '验收和清理均失败', { cause: first })
    }
    throw first
  }
}

export async function withCleanup(operation, cleanup) {
  await cleanupOnFailure(operation, cleanup)
  await cleanup()
}

// An uncaught top-level rejection exits even when Electron has refused to close.
export async function runAcceptance(verify) {
  try {
    await verify()
  } catch (error) {
    process.exitCode = 1
    console.error(inspect(error, { depth: null }))
  }
}
