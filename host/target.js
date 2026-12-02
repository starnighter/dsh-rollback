/** Resolve one finalized assistant message back to its completed turn and exact fork boundary. */

import { ERROR_CODES, RollbackError } from './errors.js'

/** Join the text blocks of a user message into a short preview. */
function previewOf(message) {
  if (!Array.isArray(message?.content)) return ''
  const text = message.content
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('')
    .trim()
  return text.length > 160 ? `${text.slice(0, 160)}…` : text
}

/**
 * Resolve the completed turn that owns one finalized assistant message.
 * @param events - complete Session event log, ascending by seq.
 * @param messageId - `assistant/message` message identity.
 * @returns the turn, its per-turn boundary, and the first user prompt preview.
 */
export function resolveTarget(events, messageId) {
  if (!Array.isArray(events) || typeof messageId !== 'string' || messageId === '') {
    throw new RollbackError(ERROR_CODES.BAD_REQUEST, 'messageId is required')
  }
  let assistant
  for (const event of events) {
    if (event?.type === 'assistant/message' && event.data?.message?.id === messageId) assistant = event
  }
  if (assistant === undefined) {
    throw new RollbackError(ERROR_CODES.MESSAGE_NOT_FOUND, `assistant message "${messageId}" was not found`)
  }
  const turn = assistant.data?.turn
  if (!Number.isSafeInteger(turn) || turn < 1) {
    throw new RollbackError(ERROR_CODES.NO_BOUNDARY, 'the assistant message belongs to no recorded turn')
  }
  const start = events.find(event => event?.type === 'turn/start' && event.data?.turn === turn)
  if (start === undefined) {
    throw new RollbackError(ERROR_CODES.NO_BOUNDARY, `turn ${turn} has no recorded start`)
  }
  const end = events.find(event => event?.type === 'turn/end' && event.data?.turn === turn)
  if (end === undefined) {
    throw new RollbackError(ERROR_CODES.NO_BOUNDARY, `turn ${turn} is not complete`)
  }
  const boundarySeq = start.seq - 1
  if (!Number.isSafeInteger(boundarySeq) || boundarySeq < 0) {
    throw new RollbackError(ERROR_CODES.NO_BOUNDARY, `turn ${turn} starts at seq ${start.seq}; no prior event exists`)
  }
  if (!events.some(event => event?.seq === boundarySeq)) {
    throw new RollbackError(ERROR_CODES.NO_BOUNDARY, `event ${boundarySeq} does not exist in the Session log`)
  }
  let prompt = ''
  for (const event of events) {
    if (event?.seq < start.seq || event?.seq > end.seq) continue
    if (event.type === 'user/message') {
      prompt = previewOf(event.data)
      if (prompt !== '') break
    }
  }
  return {
    ok: true,
    turn,
    boundarySeq,
    prompt,
    startedAt: start.time,
    messageSeq: assistant.seq,
  }
}
