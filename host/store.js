/** Durable per-Session rollback index, content-addressed captures, and recovery snapshots. */

import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { blobId } from './capture.js'

/** @returns whether an error names a missing path. */
function isMissing(error) {
  return typeof error === 'object' && error !== null && (error.code === 'ENOENT' || error.code === 'ENOTDIR')
}

/** The directory name owned by one Session id. */
function sessionKey(sessionId) {
  return createHash('sha256').update(sessionId).digest('hex').slice(0, 32)
}

/** Build an empty index record. */
function newIndex(sessionId) {
  const now = Date.now()
  return { version: 1, sessionId, createdAt: now, updatedAt: now, turns: [] }
}

/** One turn record's default shape. */
function newTurn(turn, startSeq, boundarySeq, startedAt, cwd) {
  return {
    turn,
    startSeq,
    boundarySeq,
    startedAt,
    cwd,
    repository: null,
    baselineTree: null,
    baselineError: null,
    captures: [],
    captureErrors: [],
  }
}

/**
 * Owns the plugin data directory. All mutations for one Session are serialized
 * through a promise chain, and every index update is published atomically.
 */
export class SessionStore {
  #cache = new Map()
  #queues = new Map()
  #pending = new Map()

  /**
   * @param root - absolute plugin data directory.
   * @param limits - retention and capture policy.
   * @param logger - Host logger.
   */
  constructor(root, limits, logger) {
    this.root = root
    this.limits = limits
    this.logger = logger
  }

  /** Create the root directory and warm pending markers for startup turns. */
  async init() {
    await mkdir(this.root, { recursive: true, mode: 0o700 })
    await mkdir(join(this.root, 'sessions'), { recursive: true, mode: 0o700 })
    await this.primePending()
  }

  /** Load every durable pending marker without waiting for a client route. */
  async primePending() {
    let entries
    try {
      entries = await readdir(join(this.root, 'sessions'), { withFileTypes: true })
    } catch (error) {
      if (isMissing(error)) return
      throw error
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const file = join(this.root, 'sessions', entry.name, 'pending.json')
      try {
        const text = await readFile(file, 'utf8')
        const value = JSON.parse(text)
        if (value?.version !== 1 || typeof value.sessionId !== 'string' || !Array.isArray(value.entries)) continue
        const pending = value.entries.filter(candidate => candidate !== null && typeof candidate === 'object'
          && Number.isSafeInteger(candidate.fromTurn) && Number.isSafeInteger(candidate.throughTurn)
          && Array.isArray(candidate.hidden))
        if (pending.length > 0) this.#pending.set(value.sessionId, pending)
      } catch (error) {
        if (!isMissing(error)) this.logger.warn(`rollback: could not read pending markers at ${file}: ${String(error)}`)
      }
    }
  }

  /** Read one Session's pending markers, caching them for the next step. */
  async readPending(sessionId) {
    const file = join(this.sessionDir(sessionId), 'pending.json')
    let text
    try {
      text = await readFile(file, 'utf8')
    } catch (error) {
      if (isMissing(error)) {
        this.#pending.delete(sessionId)
        return []
      }
      throw error
    }
    let value
    try { value = JSON.parse(text) } catch { value = undefined }
    if (value?.version !== 1 || value.sessionId !== sessionId || !Array.isArray(value.entries)) {
      this.logger.warn(`rollback: ignoring an unreadable pending marker for ${sessionId}`)
      return []
    }
    const pending = value.entries.filter(candidate => candidate !== null && typeof candidate === 'object'
      && Number.isSafeInteger(candidate.fromTurn) && Number.isSafeInteger(candidate.throughTurn)
      && Array.isArray(candidate.hidden))
    if (pending.length > 0) this.#pending.set(sessionId, pending)
    else this.#pending.delete(sessionId)
    return pending
  }

  /** The synchronous cache used at the next step boundary. */
  pendingSync(sessionId) {
    return this.#pending.get(sessionId) ?? []
  }

  /** Replace one Session's pending markers atomically and update the cache. */
  async writePending(sessionId, entries) {
    const dir = this.sessionDir(sessionId)
    await mkdir(dir, { recursive: true, mode: 0o700 })
    if (entries.length === 0) {
      await rm(join(dir, 'pending.json'), { force: true })
      this.#pending.delete(sessionId)
      return
    }
    const file = join(dir, 'pending.json')
    const temp = `${file}.tmp-${randomUUID()}`
    await writeFile(temp, JSON.stringify({ version: 1, sessionId, entries }), { mode: 0o600 })
    await rename(temp, file)
    this.#pending.set(sessionId, entries)
  }

  /** Clear one Session's pending markers after they are committed. */
  async clearPending(sessionId) {
    await this.writePending(sessionId, [])
  }

  /** Directory holding one Session's index, objects, and captures. */
  sessionDir(sessionId) {
    return join(this.root, 'sessions', sessionKey(sessionId))
  }

  /** Directory holding one Session's content-addressed captures. */
  captureDir(sessionId) {
    return join(this.sessionDir(sessionId), 'captures')
  }

  /** Directory holding one Session's recovery manifests. */
  recoveryDir(sessionId) {
    return join(this.sessionDir(sessionId), 'recovery')
  }

  /** Directory holding the private Git object store for one Session. */
  objectsDir(sessionId) {
    return join(this.sessionDir(sessionId), 'objects')
  }

  /** @returns the index file path. */
  #indexPath(sessionId) {
    return join(this.sessionDir(sessionId), 'session.json')
  }

  /** Create the directories a Session record needs. */
  async #ensureDirs(sessionId) {
    await mkdir(this.sessionDir(sessionId), { recursive: true, mode: 0o700 })
    await mkdir(this.captureDir(sessionId), { recursive: true, mode: 0o700 })
    await mkdir(this.objectsDir(sessionId), { recursive: true, mode: 0o700 })
  }

  /** Read and validate one stored index, bypassing the mutation chain. */
  async #loadFromDisk(sessionId) {
    let text
    try {
      text = await readFile(this.#indexPath(sessionId), 'utf8')
    } catch (error) {
      if (isMissing(error)) return undefined
      throw error
    }
    let index
    try {
      index = JSON.parse(text)
    } catch {
      this.logger.warn(`rollback: ignoring an unreadable index for ${sessionId}`)
      return undefined
    }
    if (index?.version !== 1 || index.sessionId !== sessionId || !Array.isArray(index.turns)) {
      this.logger.warn(`rollback: ignoring an incompatible index for ${sessionId}`)
      return undefined
    }
    this.#cache.set(sessionId, index)
    return index
  }

  /** Publish one index atomically. */
  async #writeIndex(sessionId, index) {
    await this.#ensureDirs(sessionId)
    const path = this.#indexPath(sessionId)
    const temp = `${path}.${process.pid}.${randomUUID()}.tmp`
    await writeFile(temp, JSON.stringify(index), { mode: 0o600 })
    await rename(temp, path)
  }

  /**
   * Read the current index, waiting for any queued mutation first.
   * @param sessionId - Session id.
   * @returns the index, or undefined when nothing was recorded.
   */
  async read(sessionId) {
    await this.#queues.get(sessionId)
    return this.#cache.get(sessionId) ?? await this.#loadFromDisk(sessionId)
  }

  /**
   * Apply one mutation under the Session's serialization chain.
   * @param sessionId - Session id.
   * @param mutate - receives the mutable index; may return a result.
   * @returns the mutation result after the index is durably replaced.
   */
  async mutate(sessionId, mutate) {
    const previous = this.#queues.get(sessionId) ?? Promise.resolve()
    const run = previous.then(async () => {
      const index = this.#cache.get(sessionId) ?? await this.#loadFromDisk(sessionId) ?? newIndex(sessionId)
      const result = await mutate(index)
      index.updatedAt = Date.now()
      await this.#writeIndex(sessionId, index)
      this.#cache.set(sessionId, index)
      return result
    })
    this.#queues.set(sessionId, run.catch(() => {}))
    return run
  }

  /** Wait for every queued index write. */
  async drain() {
    await Promise.all([...this.#queues.values()])
  }

  /**
   * Open one turn record.
   * @param sessionId - Session id.
   * @param turn - turn number.
   * @param startSeq - `turn/start` seq.
   * @param boundarySeq - inclusive seq before the turn.
   * @param startedAt - event time.
   * @param cwd - effective Session working directory.
   */
  async beginTurn(sessionId, { turn, startSeq, boundarySeq, startedAt, cwd }) {
    await this.mutate(sessionId, (index) => {
      const existing = index.turns.find(candidate => candidate.turn === turn)
      const record = newTurn(turn, startSeq, boundarySeq, startedAt, cwd)
      if (existing === undefined) index.turns.push(record)
      else Object.assign(existing, record)
    })
  }

  /**
   * Attach the turn-start snapshot (or its failure) to one turn.
   * @param sessionId - Session id.
   * @param turn - turn number.
   * @param repository - located repository facts, or null without Git.
   * @param tree - baseline tree id.
   * @param baselineError - failure message when no tree exists.
   */
  async setBaseline(sessionId, turn, repository, tree, baselineError) {
    await this.mutate(sessionId, (index) => {
      const record = index.turns.find(candidate => candidate.turn === turn)
      if (record === undefined) return
      record.repository = repository
      record.baselineTree = tree
      record.baselineError = baselineError
    })
  }

  /**
   * Add the first capture of one path in a turn.
   * @param sessionId - Session id.
   * @param turn - turn number.
   * @param path - canonical absolute path.
   * @param capture - stored capture.
   */
  async addCapture(sessionId, turn, path, capture) {
    await this.mutate(sessionId, (index) => {
      const record = index.turns.find(candidate => candidate.turn === turn)
      if (record === undefined) return
      if (record.captures.some(entry => entry.path === path)) return
      record.captures.push({ path, capture })
      record.captureErrors = (record.captureErrors ?? []).filter(entry => entry.path !== path)
    })
  }

  /**
   * Remember that a path could not be captured.
   * @param sessionId - Session id.
   * @param turn - turn number.
   * @param path - canonical absolute path.
   * @param message - failure description.
   */
  async addCaptureError(sessionId, turn, path, message) {
    await this.mutate(sessionId, (index) => {
      const record = index.turns.find(candidate => candidate.turn === turn)
      if (record === undefined) return
      if (record.captures.some(entry => entry.path === path)) return
      record.captureErrors ??= []
      if (!record.captureErrors.some(entry => entry.path === path)) record.captureErrors.push({ path, message })
    })
  }

  /**
   * Store bytes under their content hash.
   * @param sessionId - Session id.
   * @param bytes - file bytes.
   * @returns the stored file id.
   */
  async putBlob(sessionId, bytes) {
    await mkdir(this.captureDir(sessionId), { recursive: true, mode: 0o700 })
    const id = blobId(bytes)
    const file = join(this.captureDir(sessionId), id)
    await writeFile(file, bytes, { flag: 'wx', mode: 0o600 }).catch((error) => {
      if (error.code !== 'EEXIST') throw error
    })
    return id
  }

  /** Read one stored capture blob. */
  async readBlob(sessionId, file) {
    return readFile(join(this.captureDir(sessionId), file))
  }

  /**
   * Save a pre-rollback recovery manifest and keep only the newest few.
   * @param sessionId - Session id.
   * @param recovery - manifest with tree and captures.
   */
  async saveRecovery(sessionId, recovery) {
    await mkdir(this.recoveryDir(sessionId), { recursive: true, mode: 0o700 })
    const path = join(this.recoveryDir(sessionId), `${recovery.id}.json`)
    await writeFile(path, JSON.stringify({ version: 1, sessionId, ...recovery }), { mode: 0o600 })
    await this.pruneRecoveries(sessionId)
  }

  /** Keep only the newest `maxRecoveries` manifests. */
  async pruneRecoveries(sessionId) {
    const directory = this.recoveryDir(sessionId)
    let names
    try {
      names = (await readdir(directory)).filter(name => name.endsWith('.json'))
    } catch (error) {
      if (isMissing(error)) return
      throw error
    }
    if (names.length <= this.limits.maxRecoveries) return
    const entries = await Promise.all(names.map(async name => ({
      name, time: (await stat(join(directory, name))).mtimeMs,
    })))
    entries.sort((left, right) => right.time - left.time)
    await Promise.all(entries.slice(this.limits.maxRecoveries).map(entry =>
      rm(join(directory, entry.name), { force: true })))
  }

  /**
   * Read one recovery manifest.
   * @param sessionId - Session id.
   * @param id - recovery id.
   * @returns the manifest, or undefined for an unknown/foreign id.
   */
  async loadRecovery(sessionId, id) {
    if (!/^[A-Za-z0-9._-]+$/.test(id)) return undefined
    let text
    try {
      text = await readFile(join(this.recoveryDir(sessionId), `${id}.json`), 'utf8')
    } catch (error) {
      if (isMissing(error)) return undefined
      throw error
    }
    let recovery
    try {
      recovery = JSON.parse(text)
    } catch {
      return undefined
    }
    if (recovery?.version !== 1 || recovery.sessionId !== sessionId || recovery.id !== id) return undefined
    return recovery
  }

  /**
   * Remove Session directories whose last update predates the retention
   * window. Live Sessions are always retained.
   * @param isLive - whether a Session id still has a live store entry.
   */
  async cleanup(isLive) {
    if (!this.limits.retentionDays) return
    const cutoff = Date.now() - this.limits.retentionDays * 24 * 60 * 60 * 1000
    let names
    try {
      names = await readdir(join(this.root, 'sessions'))
    } catch (error) {
      if (isMissing(error)) return
      throw error
    }
    for (const name of names) {
      if (!/^[0-9a-f]{32}$/.test(name)) continue
      const directory = join(this.root, 'sessions', name)
      let index
      try {
        index = JSON.parse(await readFile(join(directory, 'session.json'), 'utf8'))
      } catch {
        continue
      }
      if (typeof index?.sessionId !== 'string' || isLive(index.sessionId)) continue
      if (typeof index.updatedAt === 'number' && index.updatedAt >= cutoff) continue
      await rm(directory, { recursive: true, force: true })
      this.#cache.delete(index.sessionId)
    }
  }
}
