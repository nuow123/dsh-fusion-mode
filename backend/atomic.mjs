// Ported unchanged algorithm from BOWLUNA/dsh-custom-mode atomic.mjs, version 2.3.2.
// Copyright (c) 2026 BOWLUNA; MIT; see ../LICENSE-BOWLUNA.
import { renameSync } from 'node:fs'
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}
export function renameWithRetry(from, to, options = {}) {
  const rename = typeof options.rename === 'function' ? options.rename : renameSync
  const sleep = typeof options.sleep === 'function' ? options.sleep : sleepSync
  const attempts = Number.isInteger(options.attempts) ? options.attempts : 8
  for (let attempt = 1; ; attempt += 1) {
    try {
      rename(from, to)
      return
    } catch (error) {
      const code = error !== null && typeof error === 'object' ? error.code : undefined
      const retryable = code === 'EPERM' || code === 'EBUSY' || code === 'EACCES'
      if (retryable !== true || attempt >= attempts) throw error
      sleep(20 * attempt)
    }
  }
}
