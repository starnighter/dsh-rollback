/** One Session's turn recorder: baseline snapshots and pre-mutation file captures. */

import { canonicalPath, captureFile } from './capture.js'
import { locateRepo, snapshotTree } from './git.js'

/** The repository subset stored in the index (the scratch directory is rebuilt on read). */
function durableRepository(repository) {
  if (repository === null) return null
  return {
    root: repository.root,
    gitDir: repository.gitDir,
    objects: repository.objects,
    env: repository.env,
    excludes: repository.excludes,
  }
}

/** Build a new turn state. */
function newState(turn, startSeq, startedAt, cwd) {
  return {
    turn,
    startSeq,
    boundarySeq: startSeq - 1,
    startedAt,
    cwd,
    captures: new Map(),
    baselineTree: null,
    baselineError: null,
    repository: null,
  }
}

/**
 * Serializes one Session's snapshot and capture work. A failed snapshot or
 * capture is recorded as a warning, never blocking the tool that follows it.
 */
export class Recorder {
  #chain = Promise.resolve()
  #state = null
  #repository = null
  #repositoryCwd = null
  #lifetime = new AbortController()

  /**
   * @param session - owning live Session.
   * @param store - durable index.
   * @param gitProvider - resolves the shared Git runner, or null when unavailable.
   * @param dataRoot - plugin root excluded from snapshots.
   * @param limits - capture and timeout policy.
   * @param logger - Host logger.
   */
  constructor(session, store, gitProvider, dataRoot, limits, logger) {
    this.session = session
    this.store = store
    this.gitProvider = gitProvider
    this.dataRoot = dataRoot
    this.limits = limits
    this.logger = logger
  }

  /** Whether this recorder has observed a turn. */
  get turn() {
    return this.#state?.turn
  }

  /**
   * Open a turn and queue its turn-start snapshot.
   * @param turn - turn number from `turn/start`.
   * @param startSeq - the event's seq.
   * @param startedAt - the event's time.
   * @param cwd - effective Session working directory.
   */
  start(turn, startSeq, startedAt, cwd) {
    if (this.#lifetime.signal.aborted) return
    const state = newState(turn, startSeq, startedAt, cwd)
    this.#state = state
    this.#enqueue(async (signal) => {
      let canonicalCwd = cwd
      try {
        canonicalCwd = await canonicalPath(cwd)
        state.cwd = canonicalCwd
      } catch {
        // Keep the recorded path when canonicalization is unavailable.
      }
      await this.store.beginTurn(this.session.id, {
        turn, startSeq, boundarySeq: state.boundarySeq, startedAt, cwd: canonicalCwd,
      })
      const loaded = await this.gitProvider()
      if (loaded === null) return
      try {
        let repository = this.#repository
        if (repository === null || this.#repositoryCwd !== canonicalCwd) {
          repository = await locateRepo(
            loaded.git,
            canonicalCwd,
            this.store.sessionDir(this.session.id),
            [this.dataRoot],
            signal,
          )
          this.#repository = repository
          this.#repositoryCwd = canonicalCwd
        }
        if (repository === null) return
        const tree = await snapshotTree(loaded.git, repository, signal)
        state.repository = durableRepository(repository)
        state.baselineTree = tree
        await this.store.setBaseline(this.session.id, turn, state.repository, tree, null)
      } catch (error) {
        if (this.#lifetime.signal.aborted) return
        const message = error instanceof Error ? error.message : String(error)
        state.baselineError = message
        this.logger.warn(`rollback: turn-start snapshot failed for ${this.session.id} turn ${turn}: ${message}`)
        await this.store.setBaseline(this.session.id, turn, durableRepository(this.#repository), null, message)
          .catch(writeError => this.logger.warn(`rollback: could not record snapshot failure: ${String(writeError)}`))
      }
    })
  }

  /**
   * Queue the capture of one path before a file tool mutates it.
   * @param path - process path of the resolved mutation target.
   * @returns after the capture is queued.
   */
  capture(path) {
    const state = this.#state
    if (state === null || this.#lifetime.signal.aborted) return
    this.#enqueue(async () => {
      let absolute
      try {
        absolute = await canonicalPath(path)
      } catch (error) {
        this.logger.warn(`rollback: could not canonicalize ${path}: ${String(error)}`)
        return
      }
      if (state.captures.has(absolute)) return
      try {
        const capture = await captureFile(
          absolute,
          bytes => this.store.putBlob(this.session.id, bytes),
          this.limits.maxFileBytes,
        )
        if (capture === undefined) return
        state.captures.set(absolute, capture)
        await this.store.addCapture(this.session.id, state.turn, absolute, capture)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        this.logger.warn(`rollback: capture failed for ${absolute}: ${message}`)
        await this.store.addCaptureError(this.session.id, state.turn, absolute, message)
          .catch(writeError => this.logger.warn(`rollback: could not record capture failure: ${String(writeError)}`))
      }
    })
  }

  /** Resolves after every queued snapshot/capture has settled. */
  settled() {
    return this.#chain
  }

  /** Abort queued work and wait for the current task to settle. */
  async dispose() {
    this.#lifetime.abort()
    await this.#chain.catch(() => {})
    this.#state = null
  }

  /** Queue work behind the current chain with contained failures. */
  #enqueue(task) {
    const run = this.#chain.then(async () => {
      if (this.#lifetime.signal.aborted) return
      try {
        await task(this.#lifetime.signal)
      } catch (error) {
        if (!this.#lifetime.signal.aborted) {
          this.logger.warn(`rollback: recorder work failed for ${this.session.id}: ${String(error)}`)
        }
      }
    })
    this.#chain = run
    return run
  }
}
