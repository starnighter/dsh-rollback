/** Whole-file captures taken before a file tool mutates a path, and their safe restoration. */

import { createHash } from 'node:crypto'
import { randomUUID } from 'node:crypto'
import { mkdir, open, readFile, realpath, rename, rm, lstat, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'

/** Bytes inspected for a NUL byte before the file is labelled binary. */
const BINARY_PROBE_BYTES = 8000

/** @returns whether a filesystem error names a missing path. */
function isMissing(error) {
  return typeof error === 'object' && error !== null && (error.code === 'ENOENT' || error.code === 'ENOTDIR')
}

/**
 * Resolve a path to a canonical absolute path, tolerating a missing final
 * component by canonicalizing the closest existing ancestor.
 * @param value - absolute or relative path.
 * @returns canonical absolute path.
 */
export async function canonicalPath(value) {
  const requested = resolve(value)
  let current = requested
  const missing = []
  for (;;) {
    try {
      const real = await realpath(current)
      return missing.length === 0 ? real : join(real, ...missing.reverse())
    } catch (error) {
      if (!isMissing(error)) throw error
      const parent = dirname(current)
      if (parent === current) return requested
      missing.push(basename(current))
      current = parent
    }
  }
}

/**
 * Store the current content of one path before a mutation.
 * @param absolute - canonical absolute path.
 * @param putBlob - content-addressed blob writer; returns the stored id.
 * @param maxBytes - inclusive cap on a stored copy.
 * @returns a capture, or undefined when the path is neither absent nor a regular file.
 */
export async function captureFile(absolute, putBlob, maxBytes) {
  let handle
  try {
    handle = await open(absolute, 'r')
  } catch (error) {
    if (isMissing(error)) return { kind: 'absent' }
    throw error
  }
  let bytes
  try {
    const info = await handle.stat()
    if (!info.isFile()) return undefined
    const probe = Buffer.allocUnsafe(maxBytes + 1)
    let length = 0
    while (length < probe.length) {
      const { bytesRead } = await handle.read(probe, length, probe.length - length, length)
      if (bytesRead === 0) break
      length += bytesRead
    }
    if (length > maxBytes) return { kind: 'oversized' }
    bytes = Buffer.from(probe.subarray(0, length))
  } finally {
    await handle.close()
  }
  const file = await putBlob(bytes)
  return { kind: 'file', file, binary: bytes.subarray(0, BINARY_PROBE_BYTES).includes(0) }
}

/**
 * Restore one captured path. A regular file is published through a sibling
 * temporary file and an atomic rename, so the restore replaces a symlink
 * instead of writing through it.
 * @param absolute - canonical absolute path.
 * @param capture - stored capture.
 * @param readBlob - blob reader returning bytes.
 * @returns the settled outcome.
 */
export async function restoreCapture(absolute, capture, readBlob) {
  if (capture.kind === 'oversized') return 'skipped'
  if (capture.kind === 'absent') {
    try {
      const info = await lstat(absolute)
      if (info.isDirectory()) {
        throw new Error(`cannot restore absent path because a directory now occupies ${absolute}`)
      }
      await rm(absolute, { force: true })
      return 'restored'
    } catch (error) {
      if (isMissing(error)) return 'unchanged'
      throw error
    }
  }
  const bytes = await readBlob(capture.file)
  const parent = dirname(absolute)
  await mkdir(parent, { recursive: true })
  const temp = join(parent, `.dsh-rollback-${process.pid}-${randomUUID()}`)
  try {
    await writeFile(temp, bytes, { mode: 0o600 })
    await rename(temp, absolute)
    return 'restored'
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {})
    throw error
  }
}

/** Hash one blob's bytes the way the store names capture files. */
export function blobId(bytes) {
  return createHash('sha1').update(bytes).digest('hex')
}

/** Read a capture blob that the store wrote. */
export async function readCaptureBlob(directory, file) {
  return readFile(join(directory, file))
}
