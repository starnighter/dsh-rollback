/** Validated runtime configuration for the conversation-rollback bundle. */

import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'

/** Expand a leading `~` or `~/` against the operating-system home. */
export function expandHomePath(value) {
  if (value === '~') return homedir()
  if (value.startsWith('~/') || value.startsWith('~\\')) return join(homedir(), value.slice(2))
  return value
}

/** Resolve the Harness home the same way the shipped home-paths helpers do. */
export function resolveDshHome() {
  const configured = process.env.DSH_HOME
  const base = typeof configured === 'string' && configured.trim() !== '' ? configured.trim() : join(homedir(), '.dsh')
  return resolve(expandHomePath(base))
}

/** Default configuration before the bundle row's values are applied. */
export function defaultConfig() {
  return {
    storageDir: join(resolveDshHome(), 'rollback'),
    retentionDays: 30,
    maxFileBytes: 2 * 1024 * 1024,
    maxFilesInPlan: 200,
    gitTimeoutMs: 30_000,
    gitOutputMaxBytes: 8 * 1024 * 1024,
    maxRecoveries: 3,
  }
}

/** Positive safe integer check used by the numeric fields. */
function positiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0
}

/**
 * Merge a raw Loader config over the defaults. Invalid fields keep their
 * defaults and are reported instead of failing the whole profile.
 * @param raw - user-supplied row config.
 * @returns the effective config and human-readable warnings.
 */
export function resolveConfig(raw) {
  const config = defaultConfig()
  const warnings = []
  const source = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}

  if (source.storageDir !== undefined) {
    if (typeof source.storageDir === 'string' && source.storageDir.trim() !== '') {
      const expanded = expandHomePath(source.storageDir.trim())
      if (isAbsolute(expanded)) config.storageDir = resolve(expanded)
      else warnings.push('storageDir must resolve to an absolute path; using the default')
    } else {
      warnings.push('storageDir must be a non-empty string; using the default')
    }
  }

  for (const field of ['retentionDays', 'maxFileBytes', 'maxFilesInPlan', 'gitTimeoutMs', 'gitOutputMaxBytes', 'maxRecoveries']) {
    if (source[field] === undefined) continue
    if (field === 'retentionDays' && Number.isSafeInteger(source[field]) && source[field] >= 0) {
      config[field] = source[field]
      continue
    }
    if (positiveInteger(source[field])) config[field] = source[field]
    else warnings.push(`${field} must be a positive safe integer; using ${config[field]}`)
  }

  return { config, warnings }
}
