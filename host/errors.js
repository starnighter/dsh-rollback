/** Stable business failures and non-fatal warnings shared by Host and Client. */

/** One handled rollback failure with a stable code. */
export class RollbackError extends Error {
  /**
   * @param code - stable wire code.
   * @param message - developer-facing description; the Client localizes by code.
   * @param details - optional JSON details such as `recovered`.
   */
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'RollbackError'
    this.code = code
    this.details = details
  }
}

/** Business failure codes returned by the rollback routes. */
export const ERROR_CODES = Object.freeze({
  BAD_REQUEST: 'bad-request',
  SESSION_NOT_FOUND: 'session-not-found',
  MESSAGE_NOT_FOUND: 'message-not-found',
  SUBAGENT_SESSION: 'subagent-session',
  NO_WORKSPACE: 'no-workspace',
  SESSION_BUSY: 'session-busy',
  NO_CHECKPOINT: 'no-checkpoint',
  NO_BOUNDARY: 'no-boundary',
  SNAPSHOT_FAILED: 'snapshot-failed',
  RESTORE_FAILED: 'restore-failed',
  CONTEXT_FAILED: 'context-failed',
  RECOVERY_FAILED: 'recovery-failed',
  UNDO_NOT_FOUND: 'undo-not-found',
  BUSY: 'busy',
  STALE_PLAN: 'stale-plan',
  STORAGE_UNAVAILABLE: 'storage-unavailable',
  WORKSPACE_UNAVAILABLE: 'workspace-unavailable',
})

/** Non-fatal plan warnings. */
export const WARNING_CODES = Object.freeze({
  NO_GIT: 'no-git',
  OUTSIDE_SCOPE: 'outside-scope',
  IGNORED_FILES: 'ignored-files',
  OVERSIZED: 'oversized',
  SUBMODULES: 'submodules',
  OTHER_WRITERS: 'other-writers',
  CAPTURE_FAILED: 'capture-failed',
  SNAPSHOT_FAILED: 'snapshot-failed',
  NO_FILE_SNAPSHOT: 'no-file-snapshot',
})

/** Convert an unknown error into a stable route payload. */
export function failurePayload(error) {
  if (error instanceof RollbackError) {
    return { ok: false, code: error.code, message: error.message, ...error.details }
  }
  return { ok: false, code: 'internal', message: error instanceof Error ? error.message : String(error) }
}
