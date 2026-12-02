/** Authenticated Host routes for the in-place rollback plan, rewind, and marker lookup. */

import { randomUUID } from 'node:crypto'
import { failurePayload, ERROR_CODES, RollbackError, WARNING_CODES } from './errors.js'
import { planRollback, restoreRollback, undoRollback } from './restore.js'
import { resolveTarget } from './target.js'

/** JSON response with the no-store policy every rollback answer carries. */
function respond(body, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
}

/** A successful business answer. */
function ok(body) {
  return respond(body, 200)
}

/** A handled business failure. Defaults to HTTP 200 so every answer is JSON. */
function fail(code, message, status = 200, details = {}) {
  return respond({ ok: false, code, message, ...details }, status)
}

/** Parse the request body as a JSON object. */
async function jsonBody(request) {
  try {
    const value = await request.json()
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : undefined
  } catch {
    return undefined
  }
}

/** Validate a non-empty string field. */
function text(value) {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/** Validate a positive turn number. */
function turnNumber(value) {
  return Number.isSafeInteger(value) && value >= 1 ? value : undefined
}

/** Dispose one session observation if it exposes the disposable protocol. */
function disposeObservation(observation) {
  try {
    observation?.[Symbol.dispose]?.()
  } catch {
    // Observation disposal is best-effort; a failure must not mask the answer.
  }
}

/** Map a session lookup failure to the stable route code. */
function sessionLookupFailure(error) {
  const code = error?.code
  if (code === 'SESSION_QUERY_SESSION_NOT_FOUND' || code === 'session/not-found') {
    return new RollbackError(ERROR_CODES.SESSION_NOT_FOUND, 'the Session does not exist')
  }
  return error
}

/** Observe one Session and dispose the lease before returning its facts. */
async function observe(deps, sessionId, signal) {
  let observation
  try {
    observation = await deps.sessionQuery.observeSession(sessionId, { signal, projectionMode: 'none' })
  } catch (error) {
    throw sessionLookupFailure(error)
  }
  try {
    if (observation.header?.origin === 'subagent' || (observation.header?.delegationDepth ?? 0) > 0) {
      throw new RollbackError(ERROR_CODES.SUBAGENT_SESSION, 'subagent Sessions do not support rollback')
    }
    return {
      header: observation.header,
      events: observation.events,
      inheritedEventCount: observation.inheritedEventCount ?? 0,
    }
  } finally {
    disposeObservation(observation)
  }
}

/** Add the other-writer warning when another running Agent shares the directory. */
function withWriters(deps, sessionId, warnings) {
  return deps.hasOtherWriters?.(sessionId) === true
    ? [...warnings, WARNING_CODES.OTHER_WRITERS]
    : warnings
}

/** The highest turn number currently recorded in one log. */
function highestTurn(events) {
  let turn = 0
  for (const event of events) {
    if (event?.type === 'turn/start' || event?.type === 'turn/end') {
      const value = event.data?.turn
      if (Number.isSafeInteger(value) && value > turn) turn = value
    }
  }
  return turn
}

/** The highest step number recorded for one turn. */
function highestStep(events, turn) {
  let step = 0
  for (const event of events) {
    if (event?.type === 'step/start' && event.data?.turn === turn) {
      const value = event.data.step
      if (Number.isSafeInteger(value) && value > step) step = value
    }
  }
  return step || 1
}

/** Parse one rollback marker message id. */
function parseMarkerId(id) {
  if (typeof id !== 'string') return undefined
  const versioned = /^rollback-marker:v(\d+):(\d+):(\d+):/.exec(id)
  if (versioned !== null) {
    const version = Number(versioned[1])
    const fromTurn = Number(versioned[2])
    const throughTurn = Number(versioned[3])
    if (![1, 2, 3].includes(version)) return undefined
    if (!Number.isSafeInteger(fromTurn) || !Number.isSafeInteger(throughTurn)) return undefined
    if (fromTurn < 1 || throughTurn < fromTurn) return undefined
    return { version, fromTurn, throughTurn }
  }
  const match = /^rollback-marker:(\d+):(\d+):/.exec(id)
  if (match === null) return undefined
  const fromTurn = Number(match[1])
  const throughTurn = Number(match[2])
  if (!Number.isSafeInteger(fromTurn) || !Number.isSafeInteger(throughTurn)) return undefined
  if (fromTurn < 1 || throughTurn < fromTurn) return undefined
  return { version: 1, fromTurn, throughTurn }
}

/** Handle `GET /api/rollback.plan`. */
async function handlePlan(ctx, deps, request) {
  await deps.ready?.()
  const url = new URL(request.url)
  const sessionId = text(url.searchParams.get('sessionId'))
  const messageId = text(url.searchParams.get('messageId'))
  if (sessionId === undefined || messageId === undefined) {
    return fail(ERROR_CODES.BAD_REQUEST, 'sessionId and messageId are required', 400)
  }
  await deps.settle(sessionId)
  const observed = await observe(deps, sessionId, request.signal)
  const target = resolveTarget(observed.events, messageId)
  const plan = await planRollback({
    store: deps.store,
    gitProvider: deps.gitProvider,
    sessionId,
    target,
    limits: deps.limits,
    extraWarnings: withWriters(deps, sessionId, []),
    signal: request.signal,
  })
  const { internal: _internal, ...wire } = plan
  return ok(wire)
}

/** Undo restored files after the context append failed. */
async function recoverFiles(deps, sessionId, recoveryId, original) {
  let recovered = false
  try {
    await undoRollback({
      store: deps.store,
      gitProvider: deps.gitProvider,
      sessionId,
      recoveryId,
    })
    recovered = true
  } catch (error) {
    deps.logger.warn(`rollback: context recovery failed for ${sessionId}: ${String(error)}`)
  }
  throw new RollbackError(
    recovered ? ERROR_CODES.CONTEXT_FAILED : ERROR_CODES.RECOVERY_FAILED,
    recovered
      ? `the workspace was restored, but the model context could not be rewound: ${original}`
      : `the model context could not be rewound and the workspace recovery failed: ${original}`,
    { recovered, recoveryId },
  )
}

/** Handle `POST /api/rollback.rewind`. */
async function handleRewind(ctx, deps, request) {
  await deps.ready?.()
  const body = await jsonBody(request)
  const sessionId = text(body?.sessionId)
  const messageId = text(body?.messageId)
  const turn = turnNumber(body?.turn)
  if (sessionId === undefined || messageId === undefined || turn === undefined) {
    return fail(ERROR_CODES.BAD_REQUEST, 'sessionId, messageId, and turn are required', 400)
  }
  if (body?.confirm !== true) {
    return fail(ERROR_CODES.BAD_REQUEST, 'confirm: true is required', 400)
  }
  if (deps.agentStatus(sessionId) === 'running') {
    return fail(ERROR_CODES.SESSION_BUSY, 'the Session is still running')
  }
  const release = deps.lock.acquire(sessionId)
  if (release === undefined) return fail(ERROR_CODES.BUSY, 'another rollback is already running for this Session')
  try {
    await deps.settle(sessionId)
    const observed = await observe(deps, sessionId, deps.lifetimeSignal)
    const target = resolveTarget(observed.events, messageId)
    if (target.turn !== turn) {
      return fail(ERROR_CODES.STALE_PLAN, `the assistant message belongs to turn ${target.turn}, not ${turn}`)
    }
    const agent = await deps.resolveAgent(sessionId)
    if (agent.status === 'running') {
      return fail(ERROR_CODES.SESSION_BUSY, 'the Session started running while the rollback was prepared')
    }
    const session = agent.session
    const surface = [...session.surface.nodes]
    const hidden = surface.filter(seq => seq > target.boundarySeq)
    const throughTurn = Math.max(target.turn, highestTurn(observed.events))

    const index = await deps.store.read(sessionId)
    const record = index?.turns?.find(candidate => candidate.turn === target.turn)
    const canRestoreFiles = record !== undefined && (
      (record.baselineTree !== null && record.baselineTree !== undefined)
      || (record.captures?.length ?? 0) > 0
    )
    const restored = canRestoreFiles
      ? await restoreRollback({
        store: deps.store,
        gitProvider: deps.gitProvider,
        sessionId,
        target,
        limits: deps.limits,
        signal: deps.lifetimeSignal,
        logger: deps.logger,
      })
      : {
        ok: true,
        recoveryId: null,
        turn: target.turn,
        boundarySeq: target.boundarySeq,
        restored: 0,
        deleted: 0,
        skipped: 0,
        warnings: [
          ...(record?.baselineError ? [WARNING_CODES.SNAPSHOT_FAILED] : []),
          WARNING_CODES.NO_FILE_SNAPSHOT,
        ],
      }

    if (agent.status === 'running') {
      if (restored.recoveryId !== null && restored.recoveryId !== undefined) {
        await recoverFiles(deps, sessionId, restored.recoveryId, 'a new turn started during the file restore')
      }
      return fail(ERROR_CODES.SESSION_BUSY, 'a new turn started while the rollback was prepared')
    }

    let marker = null
    if (hidden.length > 0) {
      // Do not add lifecycle or surface events while idle: DSH's replayed turn
      // relationships reject a marker that opens an unscheduled turn. Persist
      // the replacement now and commit it inside the next real step instead.
      const existing = await deps.store.readPending(sessionId)
      const pending = {
        id: randomUUID(),
        fromTurn: target.turn,
        throughTurn,
        hidden,
        createdAt: Date.now(),
      }
      await deps.store.writePending(sessionId, [...existing, pending])
      marker = {
        version: 3,
        pending: true,
        fromTurn: pending.fromTurn,
        throughTurn: pending.throughTurn,
        markerTurn: null,
        markerSeq: pending.createdAt,
      }
    }

    return ok({
      ...restored,
      fromTurn: marker?.fromTurn ?? target.turn,
      throughTurn: marker?.throughTurn ?? target.turn,
      markerTurn: null,
      version: marker?.version ?? null,
      markerSeq: marker?.markerSeq ?? null,
      marker,
      pending: marker !== null,
      firstTurn: target.turn === 1,
      contextChanged: marker !== null,
      warnings: withWriters(deps, sessionId, restored.warnings),
    })
  } finally {
    release()
  }
}

/** Handle `GET /api/rollback.marker`. */
async function handleMarker(ctx, deps, request) {
  await deps.ready?.()
  const url = new URL(request.url)
  const sessionId = text(url.searchParams.get('sessionId'))
  if (sessionId === undefined) return fail(ERROR_CODES.BAD_REQUEST, 'sessionId is required', 400)
  const observed = await observe(deps, sessionId, request.signal)
  const markers = []
  for (const event of observed.events) {
    if (event.seq < observed.inheritedEventCount) continue
    if (event.type !== 'system/message') continue
    if (event.surfaceOp?.op !== 'replace') continue
    const parsed = parseMarkerId(event.data?.message?.id)
    if (parsed === undefined) continue
    markers.push({
      ...parsed,
      markerTurn: Number.isSafeInteger(event.data?.turn) ? event.data.turn : parsed.throughTurn,
      markerSeq: event.seq,
    })
  }
  const pending = await deps.store.readPending(sessionId)
  pending.forEach((entry, index) => {
    markers.push({
      version: 3,
      pending: true,
      fromTurn: entry.fromTurn,
      throughTurn: entry.throughTurn,
      markerTurn: null,
      markerSeq: entry.createdAt + index,
    })
  })
  return ok({ ok: true, markers, marker: markers.at(-1) ?? null })
}

/** Wrap one handler so every thrown business failure becomes a stable JSON answer. */
function handler(deps, run, label) {
  return async (request) => {
    try {
      return await run(request)
    } catch (error) {
      const payload = failurePayload(error)
      if (payload.code === 'internal') deps.logger.warn(`rollback: ${label} failed: ${String(error)}`)
      const status = payload.code === ERROR_CODES.BAD_REQUEST ? 400 : 200
      return respond(payload, status)
    }
  }
}

/**
 * Register the exact routes. Only owner Peers reach them; the shared carrier
 * answers 403 for every other principal.
 * @returns an async disposer removing every route.
 */
export function registerRoutes(ctx, deps) {
  const disposers = [
    ctx.connection.fetch.register({
      path: '/api/rollback.plan',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: handler(deps, request => handlePlan(ctx, deps, request), 'plan'),
    }),
    ctx.connection.fetch.register({
      path: '/api/rollback.rewind',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: handler(deps, request => handleRewind(ctx, deps, request), 'rewind'),
    }),
    ctx.connection.fetch.register({
      path: '/api/rollback.marker',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: handler(deps, request => handleMarker(ctx, deps, request), 'marker'),
    }),
  ]
  return async () => {
    await Promise.all(disposers.map(dispose => dispose()))
  }
}
