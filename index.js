/**
 * Host half: record per-turn workspace snapshots, expose authenticated rollback
 * routes, and keep each final assistant message addressable by its Session.
 */

import { resolveConfig } from './host/config.js'
import { ERROR_CODES, RollbackError } from './host/errors.js'
import { createGitRunner, resolveGit, subprocessSpawner } from './host/git.js'
import { OperationLock } from './host/lock.js'
import { applyPending } from './host/pending.js'
import { Recorder } from './host/recorder.js'
import { registerRoutes } from './host/routes.js'
import { SessionStore } from './host/store.js'

/** Services the recorder and routes need from the composed Host. */
export const inject = ['connection', 'subprocess', 'fs', 'sessionQuery', 'sessionController', 'agents', 'sessions']

/** Whether one Session is a top-level conversation with a workspace. */
function eligible(session) {
  return session.header.origin !== 'subagent' && (session.header.delegationDepth ?? 0) === 0
}

/**
 * Mount the recorder, storage, and authenticated routes.
 * @param ctx - Host context.
 * @param rawConfig - bundle row config.
 */
export function apply(ctx, rawConfig) {
  const { config, warnings } = resolveConfig(rawConfig)
  for (const warning of warnings) ctx.logger.warn(`rollback: ${warning}`)
  const lifetime = new AbortController()
  const store = new SessionStore(
    config.storageDir,
    { retentionDays: config.retentionDays, maxRecoveries: config.maxRecoveries },
    ctx.logger,
  )
  const lock = new OperationLock()
  let storeFailure
  const storeReady = store.init().catch((error) => {
    storeFailure = error
    ctx.logger.warn(`rollback: storage initialization failed: ${String(error)}`)
  })
  const ready = async () => {
    await storeReady
    if (storeFailure !== undefined) {
      throw new RollbackError(ERROR_CODES.STORAGE_UNAVAILABLE,
        `rollback storage is unavailable: ${storeFailure instanceof Error ? storeFailure.message : String(storeFailure)}`)
    }
  }
  void storeReady.then(async () => {
    if (storeFailure !== undefined) return
    await store.cleanup(id => ctx.sessions.get(id) !== undefined)
  }).catch(error => ctx.logger.warn(`rollback: startup cleanup failed: ${String(error)}`))
  const recorders = new Map()
  const byId = new Map()
  const mutations = new WeakMap()

  let gitPromise
  /** Resolve the shared Git runner once; a missing Git keeps capture-only mode. */
  const gitProvider = async () => {
    gitPromise ??= (async () => {
      const executable = await resolveGit(ctx.subprocess, lifetime.signal)
      if (executable === null) {
        ctx.logger.info('rollback: git is unavailable; file-tool captures only')
        return null
      }
      return {
        git: createGitRunner(subprocessSpawner(ctx.subprocess), executable, {
          timeoutMs: config.gitTimeoutMs,
          outputMaxBytes: config.gitOutputMaxBytes,
        }),
        executable,
      }
    })().catch((error) => {
      if (!lifetime.signal.aborted) ctx.logger.warn(`rollback: git resolution failed: ${String(error)}`)
      return null
    })
    return gitPromise
  }

  /** Effective working directory for one Session. */
  const cwdOf = (session) => {
    try {
      return ctx.get('workingDirectory')?.get(session) ?? session.header.cwd
    } catch {
      return session.header.cwd
    }
  }

  /** Create or reuse one Session's recorder. */
  const recorderFor = (session, cwd) => {
    let recorder = recorders.get(session)
    if (recorder === undefined) {
      recorder = new Recorder(
        session,
        store,
        gitProvider,
        config.storageDir,
        { maxFileBytes: config.maxFileBytes },
        ctx.logger,
      )
      recorders.set(session, recorder)
      byId.set(session.id, recorder)
    }
    return recorder
  }

  /** Stop recording one Session without deleting its durable snapshots. */
  const forget = async (session) => {
    const recorder = recorders.get(session)
    recorders.delete(session)
    byId.delete(session.id)
    await recorder?.dispose()
  }

  /** Wait for every queued snapshot/capture of one Session. */
  const settle = async (sessionId) => {
    await byId.get(sessionId)?.settled()
  }

  /** Status of the live Agent owning one Session, when present. */
  const agentStatus = (sessionId) => ctx.agents.get(sessionId)?.status

  /** Resolve one Session's Agent, resuming a cold Session when required. */
  const resolveAgent = async (sessionId) => {
    let result
    try {
      result = await ctx.sessionController.resolveAgent(sessionId)
    } catch (error) {
      throw new RollbackError(ERROR_CODES.SESSION_NOT_FOUND,
        `the Session could not be resumed: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (result?.error !== undefined) {
      if (result.error.code === 'session/not-found') {
        throw new RollbackError(ERROR_CODES.SESSION_NOT_FOUND, 'the Session does not exist')
      }
      if (result.error.code === 'session/agent-busy') {
        throw new RollbackError(ERROR_CODES.SESSION_BUSY, 'the Session is busy')
      }
      throw new RollbackError(ERROR_CODES.RESTORE_FAILED, result.error.message ?? 'the Session could not be resolved')
    }
    return result.agent
  }

  /** Flush one Session's context marker to durable storage. */
  const flushSession = session => ctx.sessions.flush(session)

  /** Whether another running Agent shares one Session's working directory. */
  const hasOtherWriters = (sessionId) => {
    const session = ctx.sessions.get(sessionId)
    const cwd = session === undefined ? undefined : cwdOf(session)
    if (cwd === undefined) return false
    return ctx.agents.list().some(agent =>
      agent.id !== sessionId && agent.status === 'running' && cwdOf(agent.session) === cwd)
  }

  ctx.on('session/event', (session, event) => {
    if (!eligible(session)) return
    if (event.type === 'turn/start') {
      const cwd = cwdOf(session)
      if (typeof cwd !== 'string' || cwd === '') return
      recorderFor(session, cwd).start(event.data.turn, event.seq, event.time, cwd)
      return
    }
    if (event.type !== 'step/start') return
    const pending = store.pendingSync(session.id)
    if (pending.length === 0) return
    const turn = event.data?.turn
    const step = event.data?.step
    if (!Number.isSafeInteger(turn) || !Number.isSafeInteger(step)) return
    // The Agent appends step/start before it builds the request. Commit the
    // pending replacement at the next microtask, still before that request.
    queueMicrotask(() => {
      void applyPending(store, session, turn, step, ctx.logger).catch(error => {
        ctx.logger.warn(`rollback: pending context apply failed for ${session.id}: ${String(error)}`)
      })
    })
  })
  ctx.on('session/disposed', (session) => {
    void forget(session).catch(error => ctx.logger.warn(`rollback: recorder disposal failed: ${String(error)}`))
  })

  ctx.on('tools/pre-execute', async (exec, next) => {
    const session = exec.agent?.session
    const recorder = session === undefined ? undefined : recorders.get(session)
    if (recorder !== undefined) {
      mutations.set(exec, recorder)
      await recorder.settled()
    }
    return next()
  })

  /** Capture one resolved file-tool target before its mutation. */
  const capture = async (target, actor) => {
    const recorder = actor === undefined ? undefined : mutations.get(actor)
    if (recorder === undefined) return
    let path
    try {
      path = ctx.fs.processPath(target)
    } catch (error) {
      ctx.logger.warn(`rollback: could not resolve a capture target: ${String(error)}`)
      return
    }
    recorder.capture(path)
    await recorder.settled()
  }

  ctx.on('fs/write-intent', async (target, actor, next) => {
    const intent = await next()
    if (intent !== undefined) await capture(target, actor)
    return intent
  }, { prepend: true })
  ctx.on('fs/edit-intent', async (target, actor, next) => {
    const intent = await next()
    if (intent !== undefined) await capture(target, actor)
    return intent
  }, { prepend: true })
  ctx.on('fs/delete-intent', async (target, actor, next) => {
    const intent = await next()
    if (intent !== undefined) await capture(target, actor)
    return intent
  }, { prepend: true })

  ctx.effect(() => {
    const dispose = registerRoutes(ctx, {
      store,
      gitProvider,
      limits: config,
      lock,
      settle,
      agentStatus,
      hasOtherWriters,
      resolveAgent,
      flushSession,
      sessionQuery: ctx.sessionQuery,
      logger: ctx.logger,
      lifetimeSignal: lifetime.signal,
      ready,
    })
    return dispose
  }, 'rollback: authenticated routes')

  ctx.effect(() => async () => {
    lifetime.abort()
    await Promise.all([...recorders.values()].map(recorder => recorder.dispose()))
    await store.drain()
  }, 'rollback: drain')

  ctx.logger.info(`rollback: ready at ${config.storageDir}`)
}
