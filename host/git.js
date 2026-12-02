/** Private-repository Git snapshots, tree diffs, and scoped working-tree restoration. */

import { access, copyFile, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

/** Milliseconds a git child gets to exit after termination starts. */
const TERMINATE_GRACE_MS = 2_000
/** Retained stderr tail for diagnostics. */
const STDERR_TAIL_BYTES = 16 * 1024

/** Convert a host path to the slash-separated spelling Git uses. */
export function toPosix(value) {
  return value.split(sep).join('/')
}

/** Whether `child` is `root` or lies beneath it. */
export function isInside(root, child) {
  const path = relative(root, child)
  return path === '' || (!path.startsWith(`..${sep}`) && path !== '..' && !isAbsolute(path))
}

/**
 * A path relative to `root`, slash-separated, or null when outside.
 * @returns '' for the root itself.
 */
export function relativeInside(root, child) {
  if (!isInside(root, child)) return null
  return toPosix(relative(root, child))
}

/** A label for one absolute path inside or outside the Session directory. */
export function displayPathOf(cwd, absolute) {
  if (isInside(cwd, absolute)) {
    const path = toPosix(relative(cwd, absolute))
    return path === '' ? '.' : path
  }
  return absolute
}

/** @returns the cwd subtree path inside the repository, or null when outside. */
export function scopeOf(cwd, root) {
  return relativeInside(root, cwd)
}

/** Whether a repository-relative path belongs to the recorded cwd scope. */
export function inScope(path, scope) {
  if (scope === null) return false
  if (scope === '') return true
  return path === scope || path.startsWith(`${scope}/`)
}

/** Throw with Git's stderr when a command did not succeed. */
function ok(result, label) {
  if (result.exitCode !== 0) {
    throw new Error(`${label} failed (exit ${String(result.exitCode)}): ${result.stderr.trim() || 'no stderr'}`)
  }
  return result
}

/**
 * Build the bounded Git runner used by every operation.
 * @param spawn - capability equivalent to `ctx.subprocess.spawn`.
 * @param executable - resolved Git executable path.
 * @param limits - per-command timeout and output cap.
 */
export function createGitRunner(spawn, executable, limits) {
  return {
    /**
     * Run one Git command to completion.
     * @param args - positional arguments, never shell-interpreted.
     * @param options - cwd, extra environment, stdin, per-call output cap, cancellation.
     */
    async run(args, options) {
      const timeout = AbortSignal.timeout(limits.timeoutMs)
      const signal = AbortSignal.any([options.signal, timeout])
      const handle = spawn({
        argv: [executable, ...args],
        cwd: options.cwd,
        stdio: {
          stdin: options.stdin === undefined ? 'ignore' : { data: options.stdin },
          stdout: { maxBytes: options.maxBytes ?? limits.outputMaxBytes },
          stderr: { maxBytes: STDERR_TAIL_BYTES },
        },
        graceMs: TERMINATE_GRACE_MS,
        signal,
        env: {
          GIT_CONFIG_COUNT: '0',
          GIT_TERMINAL_PROMPT: '0',
          GIT_OPTIONAL_LOCKS: '0',
          LC_ALL: 'C',
          ...options.env,
        },
      })
      const outcome = await handle.done
      if (signal.aborted) {
        throw new Error(`git ${args.join(' ')} ${timeout.aborted ? `timed out after ${limits.timeoutMs}ms` : 'was aborted'}`)
      }
      const stdout = handle.collected.stdout?.readFrom(0) ?? { text: '', lossy: false }
      const stderr = handle.collected.stderr?.readFrom(0).text ?? ''
      return { exitCode: outcome.exitCode, stdout: stdout.text, stderr, truncated: stdout.lossy }
    },
  }
}

/** Build a spawn adapter from the Host subprocess capability. */
export function subprocessSpawner(subprocess) {
  return spec => subprocess.spawn(spec)
}

/**
 * Resolve a usable Git executable once. On macOS the Xcode command-line-tools
 * stub at /usr/bin/git opens an installer dialog, so it counts as absent
 * until the tools are selected.
 * @returns the executable path, or null.
 */
export async function resolveGit(subprocess, signal) {
  let executable
  try {
    executable = await subprocess.resolveExecutable('git', undefined, signal)
  } catch {
    return null
  }
  if (process.platform !== 'darwin' || executable !== '/usr/bin/git') return executable
  const probe = subprocess.spawn({
    argv: ['/usr/bin/xcode-select', '-p'], cwd: homedir(),
    stdio: { stdin: 'ignore', stdout: { maxBytes: 4096 }, stderr: { maxBytes: 4096 } }, graceMs: 1_000, signal,
  })
  const outcome = await probe.done.catch(() => ({ exitCode: null }))
  return outcome.exitCode === 0 ? executable : null
}

/**
 * Locate the repository enclosing a working directory and prepare its private
 * object directory. Excluded directories inside the work tree never enter a
 * snapshot.
 * @param git - bounded runner.
 * @param cwd - absolute Session working directory.
 * @param scratch - the Session data directory used for objects and indices.
 * @param excludeDirs - additional directories to exclude when inside the repo.
 * @param signal - cancellation.
 * @returns repository facts, or null outside a repository.
 */
export async function locateRepo(git, cwd, scratch, excludeDirs, signal) {
  const found = await git.run(
    ['rev-parse', '--show-toplevel', '--absolute-git-dir', '--git-path', 'objects'],
    { cwd, signal },
  )
  if (found.exitCode === 128 && /not a git repository/i.test(found.stderr)) {
    // A non-repository workspace still needs complete coverage (bash/PTC may
    // create files without an fs intent). Use a private bare repository whose
    // work tree is the Session directory; the workspace itself is untouched.
    const root = await realpath(resolve(cwd)).catch(() => resolve(cwd))
    const gitDir = join(scratch, 'workspace-git')
    const objects = join(scratch, 'objects')
    await mkdir(gitDir, { recursive: true, mode: 0o700 })
    await mkdir(objects, { recursive: true, mode: 0o700 })
    try {
      await access(join(gitDir, 'HEAD'))
    } catch {
      ok(await git.run(['init', '--bare', '--quiet', gitDir], { cwd: root, signal }), 'git init private workspace')
    }
    const excludes = new Set(['.git', 'node_modules', '.dsh'])
    for (const directory of [scratch, ...excludeDirs]) {
      const rel = relativeInside(root, directory)
      if (rel !== null && rel !== '') excludes.add(rel)
    }
    return {
      root,
      gitDir,
      scratch,
      objects,
      env: {
        GIT_DIR: gitDir,
        GIT_WORK_TREE: root,
        GIT_OBJECT_DIRECTORY: objects,
      },
      excludes: [...excludes],
    }
  }
  const lines = ok(found, 'git rev-parse').stdout.split('\n').map(line => resolve(cwd, line))
  const [root, gitDir, repositoryObjects] = lines
  if (root === undefined || gitDir === undefined || repositoryObjects === undefined) {
    throw new Error('git rev-parse returned an incomplete repository location')
  }
  const objects = join(scratch, 'objects')
  await mkdir(objects, { recursive: true, mode: 0o700 })
  const excludes = []
  for (const directory of [scratch, ...excludeDirs]) {
    const rel = relativeInside(root, directory)
    if (rel !== null && rel !== '') excludes.push(rel)
  }
  return {
    root,
    gitDir,
    scratch,
    objects,
    env: {
      GIT_OBJECT_DIRECTORY: objects,
      GIT_ALTERNATE_OBJECT_DIRECTORIES: repositoryObjects,
    },
    excludes: [...new Set(excludes)],
  }
}

/**
 * Write the current work tree (including untracked, excluding ignored files)
 * as a tree object through a private index. The repository's own index,
 * objects, work tree, and refs are not modified.
 * @returns the tree object id.
 */
export async function snapshotTree(git, repository, signal) {
  const temp = await mkdtemp(join(repository.scratch, 'index-'))
  try {
    const index = join(temp, 'index')
    await copyFile(join(repository.gitDir, 'index'), index).catch((error) => {
      if (error.code !== 'ENOENT') throw error
    })
    const env = { ...repository.env, GIT_INDEX_FILE: index }
    const spec = repository.excludes.length === 0
      ? []
      : ['--', '.', ...repository.excludes.map(path => `:(exclude)${path}`)]
    const added = await git.run(['add', '--all', '--ignore-errors', ...spec], { cwd: repository.root, env, signal })
    // `--ignore-errors` reports unreadable files through exit code 1; the index is still complete.
    if (added.exitCode !== 1) ok(added, `git add in ${repository.root}`)
    return ok(await git.run(['write-tree'], { cwd: repository.root, env, signal }), 'git write-tree').stdout.trim()
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

/** Parse `git ls-tree -r -z` output into entries. */
function parseTree(stdout) {
  const entries = []
  for (const record of stdout.split('\0')) {
    if (record === '') continue
    const tab = record.indexOf('\t')
    if (tab < 0) continue
    const [mode, type, object] = record.slice(0, tab).split(' ')
    if (mode === undefined || type === undefined || object === undefined) continue
    entries.push({ mode, type, object, path: record.slice(tab + 1) })
  }
  return entries
}

/**
 * List every tree entry inside one cwd scope.
 * @param scope - repository-relative cwd path; '' lists the whole repository.
 * @returns entries in Git order.
 */
export async function listTree(git, repository, tree, scope, signal) {
  const args = ['ls-tree', '-r', '-z', tree]
  if (scope !== '') args.push('--', scope)
  const result = ok(await git.run(args, {
    cwd: repository.root,
    env: { ...repository.env, GIT_LITERAL_PATHSPECS: '1' },
    signal,
  }), 'git ls-tree')
  if (result.truncated) throw new Error('git ls-tree output exceeded the configured cap')
  return parseTree(result.stdout)
}

/** Parse `git diff-tree -r -z --raw --no-renames` output. */
function parseRawDiff(stdout) {
  const parts = stdout.split('\0')
  const entries = []
  for (let index = 0; index + 1 < parts.length; index += 2) {
    const header = parts[index]
    const path = parts[index + 1]
    if (header === undefined || path === undefined || !header.startsWith(':')) break
    const fields = header.slice(1).split(' ')
    if (fields.length < 5) continue
    entries.push({
      oldMode: fields[0],
      newMode: fields[1],
      oldObject: fields[2],
      newObject: fields[3],
      status: fields[4],
      path,
    })
  }
  return entries
}

/**
 * Diff two trees without rename detection.
 * @returns raw entries relative to the repository root.
 */
export async function diffTrees(git, repository, before, after, signal) {
  if (before === after) return []
  const result = ok(await git.run(
    ['diff-tree', '-r', '-z', '--no-renames', '--raw', before, after],
    { cwd: repository.root, env: repository.env, signal },
  ), 'git diff-tree')
  if (result.truncated) throw new Error('git diff-tree output exceeded the configured cap')
  return parseRawDiff(result.stdout)
}

/**
 * Restore one baseline tree into the work tree for the given scope. Added
 * paths are removed by the caller; this writes the baseline entries only.
 */
export async function checkoutTree(git, repository, tree, entries, signal) {
  const paths = entries.filter(entry => entry.type === 'blob').map(entry => entry.path)
  if (paths.length === 0) return
  const temp = await mkdtemp(join(repository.scratch, 'checkout-'))
  try {
    const index = join(temp, 'index')
    const env = { ...repository.env, GIT_INDEX_FILE: index }
    ok(await git.run(['read-tree', tree], { cwd: repository.root, env, signal }), 'git read-tree')
    ok(await git.run(['checkout-index', '-f', '-z', '--stdin'], {
      cwd: repository.root,
      env,
      stdin: `${paths.join('\0')}\0`,
      signal,
    }), 'git checkout-index')
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

/**
 * Whether one exact path is a blob in the tree.
 * @param path - repository-relative path.
 * @returns true when checkout would restore something at that path.
 */
export async function treeHasPath(git, repository, tree, path, signal) {
  const result = ok(await git.run(
    ['ls-tree', '-z', tree, '--', path],
    { cwd: repository.root, env: { ...repository.env, GIT_LITERAL_PATHSPECS: '1' }, maxBytes: 64 * 1024, signal },
  ), 'git ls-tree')
  const entries = parseTree(result.stdout)
  return entries.some(entry => entry.path === path && entry.type === 'blob')
}
