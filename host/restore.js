/** Plan, restore, and undo one conversation turn's workspace state. */

import { randomUUID } from 'node:crypto'
import { lstat, rmdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { canonicalPath, captureFile, restoreCapture } from './capture.js'
import { ERROR_CODES, RollbackError, WARNING_CODES } from './errors.js'
import {
  checkoutTree, diffTrees, displayPathOf, inScope, listTree, relativeInside, scopeOf, snapshotTree,
} from './git.js'

/** @returns whether a filesystem error names a missing path. */
function isMissing(error) {
  return typeof error === 'object' && error !== null && (error.code === 'ENOENT' || error.code === 'ENOTDIR')
}

/** Canonicalize a recorded working directory without failing the rollback. */
async function canonicalCwd(value) {
  try {
    return await canonicalPath(value)
  } catch {
    return value
  }
}

/** Build a mutable repository view from one turn record. */
function repositoryOf(record, store, sessionId) {
  if (record?.repository === null || record?.repository === undefined) return null
  return { ...record.repository, scratch: store.sessionDir(sessionId) }
}

/** The turn record this rollback targets, or a no-checkpoint failure. */
function targetRecordOf(index, turn) {
  const record = index?.turns?.find(candidate => candidate.turn === turn)
  if (record === undefined) {
    throw new RollbackError(ERROR_CODES.NO_CHECKPOINT, `no rollback snapshot was recorded for turn ${turn}`)
  }
  return record
}

/**
 * Collect each path's earliest capture across the target turn and every later
 * turn. That earliest copy is the path's state when the target turn started.
 */
function collectCaptures(index, targetTurn) {
  const captures = new Map()
  const errors = []
  const turns = [...(index?.turns ?? [])].sort((left, right) => left.turn - right.turn)
  for (const record of turns) {
    if (record.turn < targetTurn) continue
    for (const entry of record.captures ?? []) {
      if (!captures.has(entry.path)) captures.set(entry.path, entry.capture)
    }
    for (const entry of record.captureErrors ?? []) errors.push(entry)
  }
  return { captures, errors }
}

/** Join a repository-relative path into an absolute host path. */
function absoluteIn(root, path) {
  return join(root, path)
}

/** Whether one captured absolute path is handled by the Git restore. */
function coveredByGit(repository, scope, baselinePaths, handledPaths, absolute) {
  if (repository === null || scope === null) return false
  const rel = relativeInside(repository.root, absolute)
  if (rel === null || !inScope(rel, scope)) return false
  return baselinePaths.has(rel) || handledPaths.has(rel)
}

/** Build the set of repository paths whose change Git itself will restore. */
function handledByGit(diff, scope) {
  const handled = new Set()
  for (const entry of diff) {
    if (entry.oldMode === '160000' || entry.newMode === '160000') continue
    if (!inScope(entry.path, scope)) continue
    handled.add(entry.path)
  }
  return handled
}

/** Build the file list and warnings for one plan. */
async function describe({
  store, gitProvider, sessionId, target, limits, extraWarnings, signal,
}) {
  const index = await store.read(sessionId)
  const record = index?.turns?.find(candidate => candidate.turn === target.turn)
  const { captures, errors } = record === undefined
    ? { captures: new Map(), errors: [] }
    : collectCaptures(index, target.turn)
  const cwd = record?.cwd !== undefined
    ? await canonicalCwd(record.cwd)
    : target.cwd ?? ''
  const warnings = new Set(extraWarnings ?? [])
  if (record === undefined) warnings.add(WARNING_CODES.NO_FILE_SNAPSHOT)
  let oversized = 0
  let captureErrorCount = 0
  for (const capture of captures.values()) if (capture.kind === 'oversized') oversized += 1
  for (const error of errors) {
    captureErrorCount += 1
    if (captureErrorCount === 1) warnings.add(WARNING_CODES.CAPTURE_FAILED)
  }
  if (oversized > 0) warnings.add(WARNING_CODES.OVERSIZED)

  const files = new Map()
  let git = false
  let repository = null
  let scope = null
  let baselinePaths = new Set()
  let handledPaths = new Set()
  const loaded = await gitProvider()
  const gitRunner = loaded?.git ?? null

  if (record?.repository !== null && record?.repository !== undefined) {
    repository = repositoryOf(record, store, sessionId)
    scope = scopeOf(cwd, repository.root)
    if (scope === null) {
      warnings.add(WARNING_CODES.OUTSIDE_SCOPE)
      repository = null
    } else if (scope !== '') {
      warnings.add(WARNING_CODES.OUTSIDE_SCOPE)
    }
  } else if (record !== undefined && captures.size > 0) {
    warnings.add(WARNING_CODES.NO_GIT)
  }

  if (record?.baselineTree !== null && record?.baselineTree !== undefined && repository !== null) {
    if (gitRunner === null) {
      warnings.add(WARNING_CODES.SNAPSHOT_FAILED)
    } else {
      try {
        const current = await snapshotTree(gitRunner, repository, signal)
        const baselineEntries = await listTree(gitRunner, repository, record.baselineTree, scope, signal)
        baselinePaths = new Set(baselineEntries.filter(entry => entry.type === 'blob').map(entry => entry.path))
        const diff = await diffTrees(gitRunner, repository, record.baselineTree, current, signal)
        const handled = handledByGit(diff, scope)
        for (const entry of diff) {
          if (entry.oldMode === '160000' || entry.newMode === '160000') {
            warnings.add(WARNING_CODES.SUBMODULES)
            continue
          }
          if (!inScope(entry.path, scope)) continue
          const absolute = absoluteIn(repository.root, entry.path)
          files.set(absolute, {
            display: displayPathOf(cwd, absolute),
            change: entry.status === 'A' ? 'delete' : 'restore',
          })
        }
        git = true
        handledPaths = handled
      } catch (error) {
        if (signal.aborted) throw error
        warnings.add(WARNING_CODES.SNAPSHOT_FAILED)
      }
    }
  } else if (record?.repository !== null && record?.repository !== undefined) {
    warnings.add(WARNING_CODES.SNAPSHOT_FAILED)
  }
  if (record?.baselineTree !== null && record?.baselineTree !== undefined && repository === null) {
    warnings.add(WARNING_CODES.SNAPSHOT_FAILED)
  }

  for (const [absolute, capture] of captures) {
    if (capture.kind === 'oversized') continue
    if (repository !== null && coveredByGit(repository, scope, baselinePaths, handledPaths, absolute)) continue
    if (!files.has(absolute)) {
      files.set(absolute, {
        display: displayPathOf(cwd, absolute),
        change: capture.kind === 'absent' ? 'delete' : 'restore',
      })
    }
  }
  if (repository !== null && (files.size > 0 || captures.size > 0)) {
    warnings.add(WARNING_CODES.IGNORED_FILES)
  }

  if (files.size === 0 && captures.size === 0 && !git) {
    warnings.add(WARNING_CODES.NO_FILE_SNAPSHOT)
    if (record?.baselineError) warnings.add(WARNING_CODES.SNAPSHOT_FAILED)
    else if (record?.baselineTree !== null && record?.baselineTree !== undefined) warnings.add(WARNING_CODES.SNAPSHOT_FAILED)
    else if (record?.repository !== null && record?.repository !== undefined) warnings.add(WARNING_CODES.SNAPSHOT_FAILED)
  }

  const ordered = [...files.values()].sort((left, right) => (
    left.display < right.display ? -1 : left.display > right.display ? 1 : 0
  ))
  const total = ordered.length
  const restoreCount = ordered.filter(file => file.change === 'restore').length
  const deleteCount = ordered.filter(file => file.change === 'delete').length
  return {
    ok: true,
    turn: target.turn,
    boundarySeq: target.boundarySeq,
    prompt: target.prompt,
    startedAt: target.startedAt,
    git,
    files: ordered.slice(0, limits.maxFilesInPlan),
    total,
    truncated: total > limits.maxFilesInPlan,
    restoreCount,
    deleteCount,
    warnings: [...warnings],
    oversized,
    captureErrorCount,
    // Internal facts used by restore without exposing them on the wire.
    internal: { index, record, repository, scope, baselinePaths },
  }
}

/**
 * Read-only rollback plan for one finalized assistant message.
 * @returns the wire plan (internal facts removed by the route serialization).
 */
export async function planRollback({ store, gitProvider, sessionId, target, limits, extraWarnings, signal }) {
  return describe({ store, gitProvider, sessionId, target, limits, extraWarnings, signal })
}

/** Capture the current state of every path a recovery must be able to restore. */
async function saveRecovery({
  store, sessionId, record, cwd, repository, tree, captures, scope, baselinePaths, handledPaths, maxFileBytes,
}) {
  const recoveryCaptures = []
  for (const [absolute, capture] of captures) {
    if (capture.kind === 'oversized') continue
    if (tree !== null && coveredByGit(repository, scope, baselinePaths, handledPaths, absolute)) continue
    const current = await captureFile(absolute, bytes => store.putBlob(sessionId, bytes), maxFileBytes)
    if (current !== undefined) recoveryCaptures.push({ path: absolute, capture: current })
  }
  const id = `${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`
  await store.saveRecovery(sessionId, {
    id,
    turn: record.turn,
    cwd,
    createdAt: Date.now(),
    repository: record.repository,
    tree,
    captures: recoveryCaptures,
  })
  return id
}

/** Delete one path that the current tree added under the restored scope. */
async function deleteAdded(repository, scope, entries) {
  let deleted = 0
  for (const entry of entries) {
    if (entry.status !== 'A' || entry.newMode === '160000') continue
    if (!inScope(entry.path, scope)) continue
    const absolute = absoluteIn(repository.root, entry.path)
    try {
      await lstat(absolute)
    } catch (error) {
      if (isMissing(error)) continue
      throw error
    }
    await unlink(absolute)
    deleted += 1
  }
  return deleted
}

/** Remove empty directories that would block a baseline file at the same path. */
async function clearBlockingDirectories(repository, entries, baselinePaths) {
  const added = entries.filter(entry => entry.status === 'A' && entry.newMode !== '160000')
  for (const entry of added) {
    const parts = entry.path.split('/')
    for (let index = 1; index < parts.length; index += 1) {
      const candidate = parts.slice(0, index).join('/')
      if (!baselinePaths.has(candidate)) continue
      try {
        await rmdir(absoluteIn(repository.root, candidate))
      } catch (error) {
        if (error.code === 'ENOTEMPTY' || isMissing(error)) continue
        throw error
      }
    }
  }
}

/** Restore one prepared snapshot (tree and/or captures). */
async function applySnapshot({
  store, sessionId, repository, tree, captures, scope, baselinePaths, handledPaths, gitRunner, signal, checkCoverage,
}) {
  let restored = 0
  let deleted = 0
  let skipped = 0
  if (tree !== null) {
    if (gitRunner === null || repository === null) {
      throw new Error('Git is unavailable, so the recorded tree cannot be restored')
    }
    const current = await snapshotTree(gitRunner, repository, signal)
    const entries = await listTree(gitRunner, repository, tree, scope, signal)
    if (baselinePaths.size === 0) {
      for (const entry of entries) if (entry.type === 'blob') baselinePaths.add(entry.path)
    }
    const diff = await diffTrees(gitRunner, repository, tree, current, signal)
    deleted += await deleteAdded(repository, scope, diff)
    await clearBlockingDirectories(repository, diff, baselinePaths)
    await checkoutTree(gitRunner, repository, tree, entries, signal)
    restored += entries.filter(entry => entry.type === 'blob').length
  }
  for (const [absolute, capture] of captures) {
    if (checkCoverage && tree !== null
      && coveredByGit(repository, scope, baselinePaths, handledPaths, absolute)) continue
    const status = await restoreCapture(absolute, capture, file => store.readBlob(sessionId, file))
    if (status === 'skipped') skipped += 1
    else if (status === 'restored') restored += 1
  }
  return { restored, deleted, skipped }
}

/** Restore one saved recovery manifest. */
async function restoreRecovery({ store, sessionId, recovery, gitRunner, signal }) {
  const repository = recovery.repository === null || recovery.repository === undefined
    ? null
    : { ...recovery.repository, scratch: store.sessionDir(sessionId) }
  const cwd = await canonicalCwd(recovery.cwd)
  const scope = repository === null ? null : scopeOf(cwd, repository.root)
  const baselinePaths = new Set()
  if (recovery.tree !== null) {
    if (gitRunner === null || repository === null || scope === null) {
      throw new Error('the recovery tree cannot be restored without Git')
    }
    const entries = await listTree(gitRunner, repository, recovery.tree, scope, signal)
    for (const entry of entries) if (entry.type === 'blob') baselinePaths.add(entry.path)
    await applySnapshot({
      store, sessionId, repository, tree: recovery.tree,
      captures: new Map((recovery.captures ?? []).map(entry => [entry.path, entry.capture])),
      scope, baselinePaths, handledPaths: new Set(), gitRunner, signal, checkCoverage: false,
    })
    return
  }
  for (const entry of recovery.captures ?? []) {
    await restoreCapture(entry.path, entry.capture, file => store.readBlob(sessionId, file))
  }
}

/**
 * Restore the workspace to the target turn's start and return a recovery id.
 * A failure after the first mutation attempts an automatic recovery.
 */
export async function restoreRollback({
  store, gitProvider, sessionId, target, limits, signal, logger,
}) {
  const index = await store.read(sessionId)
  const record = targetRecordOf(index, target.turn)
  const { captures, errors } = collectCaptures(index, target.turn)
  const loaded = await gitProvider()
  const gitRunner = loaded?.git ?? null
  const cwd = await canonicalCwd(record.cwd)
  const repository = repositoryOf(record, store, sessionId)
  const scope = repository === null ? null : scopeOf(cwd, repository.root)
  const warnings = new Set()
  let oversized = 0
  for (const capture of captures.values()) if (capture.kind === 'oversized') oversized += 1
  if (oversized > 0) warnings.add(WARNING_CODES.OVERSIZED)
  if (errors.length > 0) warnings.add(WARNING_CODES.CAPTURE_FAILED)
  if (repository === null) warnings.add(WARNING_CODES.NO_GIT)
  else if (scope === null) warnings.add(WARNING_CODES.OUTSIDE_SCOPE)
  else if (scope !== '') warnings.add(WARNING_CODES.OUTSIDE_SCOPE)
  if (repository !== null) warnings.add(WARNING_CODES.IGNORED_FILES)
  if ((record.baselineTree !== null && repository === null) || (record.baselineError && record.baselineTree === null)) {
    warnings.add(WARNING_CODES.SNAPSHOT_FAILED)
  }

  if (record.baselineTree === null && captures.size === 0) {
    const reason = record.baselineError ? `: ${record.baselineError}` : ''
    throw new RollbackError(ERROR_CODES.NO_CHECKPOINT, `turn ${target.turn} has no usable rollback snapshot${reason}`)
  }
  if (repository !== null && record.baselineTree !== null && gitRunner === null) {
    if (captures.size === 0) {
      throw new RollbackError(ERROR_CODES.SNAPSHOT_FAILED, 'Git is unavailable, so the recorded snapshot cannot be restored')
    }
    warnings.add(WARNING_CODES.SNAPSHOT_FAILED)
  }

  let currentTree = null
  let baselineEntries = []
  const baselinePaths = new Set()
  let handledPaths = new Set()
  if (repository !== null && record.baselineTree !== null && gitRunner !== null && scope !== null) {
    try {
      currentTree = await snapshotTree(gitRunner, repository, signal)
      baselineEntries = await listTree(gitRunner, repository, record.baselineTree, scope, signal)
      for (const entry of baselineEntries) if (entry.type === 'blob') baselinePaths.add(entry.path)
      const currentDiff = await diffTrees(gitRunner, repository, record.baselineTree, currentTree, signal)
      handledPaths = handledByGit(currentDiff, scope)
    } catch (error) {
      if (signal.aborted) throw error
      throw new RollbackError(ERROR_CODES.SNAPSHOT_FAILED,
        `could not read the current workspace state: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  let recoveryId
  try {
    recoveryId = await saveRecovery({
      store, sessionId, record, cwd, repository, tree: currentTree, captures,
      scope: scope ?? '', baselinePaths, handledPaths, maxFileBytes: limits.maxFileBytes,
    })
  } catch (error) {
    throw new RollbackError(ERROR_CODES.RESTORE_FAILED,
      `could not create the pre-rollback safety snapshot: ${error instanceof Error ? error.message : String(error)}`)
  }

  try {
    const applied = await applySnapshot({
      store, sessionId, repository,
      tree: repository !== null && gitRunner !== null && scope !== null ? record.baselineTree ?? null : null,
      captures, scope: scope ?? '', baselinePaths, handledPaths, gitRunner, signal, checkCoverage: true,
    })
    return {
      ok: true,
      recoveryId,
      turn: record.turn,
      boundarySeq: target.boundarySeq,
      restored: applied.restored,
      deleted: applied.deleted,
      skipped: applied.skipped,
      warnings: [...warnings],
    }
  } catch (error) {
    if (signal.aborted) throw error
    const original = error instanceof Error ? error.message : String(error)
    let recovered = false
    try {
      const recovery = await store.loadRecovery(sessionId, recoveryId)
      if (recovery !== undefined) {
        await restoreRecovery({ store, sessionId, recovery, gitRunner, signal })
        recovered = true
      }
    } catch (recoveryError) {
      logger.warn(`rollback: automatic recovery failed for ${sessionId}: ${String(recoveryError)}`)
    }
    if (recovered) {
      throw new RollbackError(ERROR_CODES.RESTORE_FAILED, `rollback failed and the workspace was restored: ${original}`, {
        recovered: true,
      })
    }
    throw new RollbackError(ERROR_CODES.RECOVERY_FAILED,
      `rollback failed and automatic recovery did not complete: ${original}`, { recoveryId })
  }
}

/** Restore one pre-rollback recovery manifest (used when the client-side fork fails). */
export async function undoRollback({ store, gitProvider, sessionId, recoveryId }) {
  const recovery = await store.loadRecovery(sessionId, recoveryId)
  if (recovery === undefined) {
    throw new RollbackError(ERROR_CODES.UNDO_NOT_FOUND, `recovery "${recoveryId}" was not found`)
  }
  const loaded = await gitProvider()
  try {
    await restoreRecovery({
      store, sessionId, recovery, gitRunner: loaded?.git ?? null, signal: AbortSignal.timeout(120_000),
    })
  } catch (error) {
    throw new RollbackError(ERROR_CODES.RECOVERY_FAILED,
      `could not restore the pre-rollback snapshot: ${error instanceof Error ? error.message : String(error)}`,
      { recoveryId })
  }
  return { ok: true }
}
