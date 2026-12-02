/** Deferred rollback markers: written at rollback time, committed inside the next real step. */

import { randomUUID } from 'node:crypto'

/**
 * Commit one Session's pending surface replacements inside the open step.
 * The caller must invoke this before the first model request of that step.
 * @param store - rollback Session store.
 * @param session - live Session whose step just opened.
 * @param turn - open turn number.
 * @param step - open step number.
 * @param logger - Host logger.
 * @returns whether any pending entry was committed.
 */
export async function applyPending(store, session, turn, step, logger) {
  const entries = store.pendingSync(session.id)
  if (entries.length === 0) return false
  let applied = 0
  for (const entry of entries) {
    const hidden = new Set(entry.hidden)
    const surface = [...session.surface.nodes]
    const head = surface[0]
    let run = []
    const flush = () => {
      if (run.length === 0) return
      const start = run[0]
      const end = run[run.length - 1]
      try {
        session.append('system/message', {
          turn,
          step,
          message: {
            role: 'system',
            id: `rollback-marker:v3:${entry.fromTurn}:${entry.throughTurn}:${randomUUID()}`,
            content: [],
            source: { kind: 'system-prompt' },
          },
        }, {
          surfaceOp: { op: 'replace', startSeq: start, endSeq: end },
          sourceEventSeqs: [...run],
        })
        applied += 1
      } catch (error) {
        logger.warn(`rollback: pending context replacement failed for ${session.id}: ${String(error)}`)
      }
      run = []
    }
    for (const seq of surface) {
      if (seq === head) {
        flush()
        continue
      }
      if (hidden.has(seq)) {
        run.push(seq)
      } else {
        flush()
      }
    }
    flush()
  }
  if (applied > 0) await store.clearPending(session.id)
  return applied > 0
}
