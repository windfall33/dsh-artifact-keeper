/**
 * Artifact Keeper engine.
 *
 * Pure Node filesystem logic shared by the Host plugin, HTTP API, and tests.
 * It never touches a file unless a fresh scan proves the path is an allowed
 * scratch/cache candidate, is not protected, and the caller confirmed cleanup.
 */
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

export const STATE_DIR_NAME = '.artifact-keeper'
export const TRASH_DIR_NAME = 'trash'
export const STATE_FILE_NAME = 'state.json'

export const DEFAULT_SCRATCH_ROOTS = ['.tmp', 'tmp', 'scratch', '_scratch', '.scratch']
export const DEFAULT_CACHE_DIR_NAMES = [
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.cache',
  '.turbo',
  '.parcel-cache',
  '.vite',
  'coverage',
  '.nyc_output',
  'playwright-report',
  'test-results',
]

export const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  scratchRoots: DEFAULT_SCRATCH_ROOTS,
  cacheDirNames: DEFAULT_CACHE_DIR_NAMES,
  protectedPaths: [],
  minAgeHours: 72,
  autoClean: false,
  trashRetentionDays: 7,
  autoPurgeTrash: true,
  maxItemsReturned: 200,
  includeDependencyDirs: false,
})

const IS_WIN = process.platform === 'win32'
const MAX_CACHE_DEPTH = 10
const MAX_SCAN_WARNINGS = 12
const BATCH_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/
const SKIP_WALK_NAMES = new Set([
  '.git',
  '.hg',
  '.svn',
  STATE_DIR_NAME,
  'node_modules',
  '.venv',
  'venv',
  'bower_components',
])

function isMissing(error) {
  return error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')
}

function cloneDefaults() {
  return {
    ...DEFAULT_CONFIG,
    scratchRoots: [...DEFAULT_SCRATCH_ROOTS],
    cacheDirNames: [...DEFAULT_CACHE_DIR_NAMES],
    protectedPaths: [],
  }
}

function asStringArray(value, field, fallback) {
  if (value === undefined || value === null) return [...fallback]
  if (!Array.isArray(value)) throw new TypeError(`${field} must be an array of strings`)
  const out = []
  for (const entry of value) {
    if (typeof entry !== 'string') throw new TypeError(`${field} must contain only strings`)
    const trimmed = entry.trim()
    if (trimmed !== '') out.push(trimmed)
  }
  return [...new Set(out)]
}

function normalizeRelativeDir(raw, field) {
  if (typeof raw !== 'string') throw new TypeError(`${field} entries must be strings`)
  const slash = raw.trim().replaceAll('\\', '/').replace(/^\.\/+/, '').replace(/\/+$/, '')
  if (slash === '' || slash === '.' || path.posix.isAbsolute(slash) || /^[A-Za-z]:/.test(slash)) {
    throw new TypeError(`${field} entry must stay inside the workspace: ${raw}`)
  }
  const parts = slash.split('/')
  if (parts.some((part) => part === '' || part === '.' || part === '..')) {
    throw new TypeError(`${field} entry must stay inside the workspace: ${raw}`)
  }
  if (parts[0] === STATE_DIR_NAME || parts[0] === '.git') {
    throw new TypeError(`${field} cannot target ${parts[0]}`)
  }
  return parts.join('/')
}

function normalizeCacheName(raw, field) {
  if (typeof raw !== 'string') throw new TypeError(`${field} entries must be strings`)
  const name = raw.trim()
  if (name === '' || name === '.' || name === '..' || name.includes('/') || name.includes('\\') || /^[A-Za-z]:/.test(name)) {
    throw new TypeError(`${field} entry must be a single directory name: ${raw}`)
  }
  if (name === STATE_DIR_NAME || name === '.git') {
    throw new TypeError(`${field} cannot target ${name}`)
  }
  return name
}

function normalizePattern(raw, field) {
  if (typeof raw !== 'string') throw new TypeError(`${field} entries must be strings`)
  const original = raw.trim()
  if (original === '') return ''
  let slash = original.replaceAll('\\', '/').replace(/^\.\/+/, '').replace(/^\/+/, '')
  if (path.isAbsolute(original) || /^[A-Za-z]:/.test(original)) {
    throw new TypeError(`${field} entry must be workspace-relative: ${raw}`)
  }
  const segments = slash.split('/')
  if (segments.some((part) => part === '..')) {
    throw new TypeError(`${field} entry must stay inside the workspace: ${raw}`)
  }
  if (slash !== '/' && slash.endsWith('/')) slash = slash.replace(/\/+$/, '') + '/**'
  return slash
}

/** Validate and materialize the plugin configuration. */
export function normalizeConfig(input = {}) {
  const raw = input && typeof input === 'object' ? input : {}
  const base = cloneDefaults()
  const scratchRoots = asStringArray(raw.scratchRoots, 'scratchRoots', base.scratchRoots)
    .map((entry) => normalizeRelativeDir(entry, 'scratchRoots'))
  if (scratchRoots.length === 0) throw new TypeError('scratchRoots must contain at least one directory')
  const uniqueRoots = []
  for (const root of scratchRoots) {
    if (uniqueRoots.some((existing) => root === existing || root.startsWith(existing + '/'))) continue
    for (let i = uniqueRoots.length - 1; i >= 0; i -= 1) {
      if (uniqueRoots[i].startsWith(root + '/')) uniqueRoots.splice(i, 1)
    }
    uniqueRoots.push(root)
  }
  const cacheDirNames = asStringArray(raw.cacheDirNames, 'cacheDirNames', base.cacheDirNames)
    .map((entry) => normalizeCacheName(entry, 'cacheDirNames'))
  const protectedPaths = asStringArray(raw.protectedPaths, 'protectedPaths', [])
    .map((entry) => normalizePattern(entry, 'protectedPaths'))
    .filter(Boolean)
  const minAgeHours = raw.minAgeHours === undefined ? base.minAgeHours : Number(raw.minAgeHours)
  if (!Number.isFinite(minAgeHours) || minAgeHours < 0) throw new TypeError('minAgeHours must be a non-negative number')
  const trashRetentionDays = raw.trashRetentionDays === undefined ? base.trashRetentionDays : Number(raw.trashRetentionDays)
  if (!Number.isFinite(trashRetentionDays) || trashRetentionDays <= 0) throw new TypeError('trashRetentionDays must be a positive number')
  const maxItemsReturned = raw.maxItemsReturned === undefined ? base.maxItemsReturned : Number(raw.maxItemsReturned)
  if (!Number.isSafeInteger(maxItemsReturned) || maxItemsReturned < 1 || maxItemsReturned > 2000) {
    throw new TypeError('maxItemsReturned must be an integer between 1 and 2000')
  }
  return {
    enabled: raw.enabled === undefined ? base.enabled : raw.enabled === true,
    scratchRoots: uniqueRoots,
    cacheDirNames: [...new Set(cacheDirNames)],
    protectedPaths: [...new Set(protectedPaths)],
    minAgeHours,
    autoClean: raw.autoClean === true,
    trashRetentionDays,
    autoPurgeTrash: raw.autoPurgeTrash === undefined ? base.autoPurgeTrash : raw.autoPurgeTrash === true,
    maxItemsReturned,
    includeDependencyDirs: raw.includeDependencyDirs === true,
  }
}

function toPosix(value) {
  return value.split(path.sep).join('/')
}

function pathKey(absPath) {
  const resolved = path.resolve(absPath)
  return IS_WIN ? resolved.toLowerCase() : resolved
}

function isInside(root, target) {
  const rel = path.relative(root, target)
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel)
}

function isInsideOrEqual(root, target) {
  return path.resolve(root) === path.resolve(target) || isInside(root, target)
}

function toAbs(workspace, relPath) {
  return path.join(workspace, ...relPath.split('/'))
}

function normalizeRelInput(raw) {
  if (typeof raw !== 'string') throw new TypeError('path must be a string')
  const slash = raw.trim().replaceAll('\\', '/').replace(/^\.\/+/, '').replace(/\/+$/, '')
  if (slash === '') throw new TypeError('path is required')
  if (path.posix.isAbsolute(slash) || /^[A-Za-z]:/.test(slash)) throw new TypeError('path must be workspace-relative')
  const parts = slash.split('/')
  if (parts.some((part) => part === '' || part === '.' || part === '..')) {
    throw new TypeError('path must stay inside the workspace')
  }
  if (parts[0] === STATE_DIR_NAME || parts[0] === '.git') throw new TypeError(`path cannot target ${parts[0]}`)
  return parts.join('/')
}

function stableId(relPath) {
  return createHash('sha1').update(relPath).digest('hex').slice(0, 12)
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function globToRegExp(pattern) {
  let out = ''
  const input = pattern.replaceAll('\\', '/')
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i]
    if (char === '*') {
      if (input[i + 1] === '*') {
        i += 1
        if (input[i + 1] === '/') {
          i += 1
          out += '(?:.*/)?'
        } else {
          out += '.*'
        }
      } else {
        out += '[^/]*'
      }
    } else if (char === '?') {
      out += '[^/]'
    } else {
      out += escapeRegExp(char)
    }
  }
  return new RegExp('^' + out + '$', IS_WIN ? 'i' : '')
}

function compilePattern(pattern) {
  const clean = pattern.replaceAll('\\', '/').replace(/^\.\/+/, '').replace(/^\/+/, '')
  const hasSlash = clean.includes('/')
  const hasGlob = /[*?]/.test(clean)
  if (!hasSlash) {
    const re = globToRegExp(clean)
    if (!hasGlob) {
      return (rel) => {
        if (IS_WIN ? rel.toLowerCase() === clean.toLowerCase() : rel === clean) return true
        return rel.split('/').some((part) => (IS_WIN ? part.toLowerCase() === clean.toLowerCase() : part === clean))
      }
    }
    return (rel) => re.test(rel) || rel.split('/').some((part) => re.test(part))
  }
  if (!hasGlob) {
    const prefix = IS_WIN ? clean.toLowerCase() : clean
    return (rel) => {
      const candidate = IS_WIN ? rel.toLowerCase() : rel
      return candidate === prefix || candidate.startsWith(prefix + '/')
    }
  }
  const re = globToRegExp(clean)
  const prefix = clean.endsWith('/**') ? clean.slice(0, -3) : undefined
  return (rel) => re.test(rel) || (prefix !== undefined && (IS_WIN ? rel.toLowerCase() === prefix.toLowerCase() : rel === prefix))
}

async function lstatIfExists(abs) {
  try {
    return await fs.lstat(abs)
  } catch (error) {
    if (isMissing(error)) return undefined
    throw error
  }
}

async function readJsonFile(file) {
  try {
    const text = await fs.readFile(file, 'utf8')
    return JSON.parse(text)
  } catch (error) {
    if (isMissing(error)) return undefined
    return { __error: error }
  }
}

async function atomicWrite(file, text) {
  const dir = path.dirname(file)
  const temp = path.join(dir, `.tmp-${process.pid}-${randomBytes(4).toString('hex')}`)
  await fs.writeFile(temp, text, 'utf8')
  try {
    await fs.rename(temp, file)
  } catch (error) {
    await fs.rm(temp, { force: true })
    if (error.code === 'EEXIST' || error.code === 'EPERM') {
      await fs.rm(file, { force: true })
      await fs.rename(temp, file)
      return
    }
    throw error
  }
}

function stateFile(workspace) {
  return path.join(workspace, STATE_DIR_NAME, STATE_FILE_NAME)
}

function trashRoot(workspace) {
  return path.join(workspace, STATE_DIR_NAME, TRASH_DIR_NAME)
}

async function readState(workspace) {
  const file = stateFile(workspace)
  let parsed
  try {
    parsed = JSON.parse(await fs.readFile(file, 'utf8'))
  } catch (error) {
    if (isMissing(error)) return { state: { version: 1, keep: [] }, warning: undefined }
    return { state: { version: 1, keep: [] }, warning: 'state-unreadable' }
  }
  const keep = []
  if (parsed && Array.isArray(parsed.keep)) {
    for (const entry of parsed.keep) {
      try {
        keep.push(normalizeRelInput(entry))
      } catch {
        // Ignore malformed pins; never widen permissions from corrupt state.
      }
    }
  }
  return { state: { version: 1, keep: [...new Set(keep)] }, warning: undefined }
}

async function writeState(workspace, state) {
  const file = stateFile(workspace)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await atomicWrite(file, JSON.stringify({ version: 1, keep: state.keep }, null, 2) + '\n')
}

async function assertRealWorkspace(workspace) {
  if (typeof workspace !== 'string' || workspace.trim() === '') throw new TypeError('workspace is required')
  const abs = path.resolve(workspace)
  let real
  try {
    real = await fs.realpath(abs)
  } catch {
    throw new TypeError('workspace does not exist')
  }
  const stat = await fs.stat(real)
  if (!stat.isDirectory()) throw new TypeError('workspace must be a directory')
  return real
}

async function collectPackageReferences(workspace, packageFile, reason, add) {
  const manifest = await readJsonFile(packageFile)
  if (!manifest || typeof manifest !== 'object' || manifest.__error) return
  const baseDir = path.dirname(packageFile)
  const sections = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
  for (const section of sections) {
    const deps = manifest[section]
    if (!deps || typeof deps !== 'object') continue
    for (const [name, spec] of Object.entries(deps)) {
      if (typeof spec !== 'string') continue
      const match = /^(?:file|link|portal):(.+)$/.exec(spec)
      if (!match) continue
      const target = path.resolve(baseDir, match[1])
      if (isInside(workspace, target)) add(target, `${reason}:${name}`)
    }
  }
}

async function collectProtectedFiles(workspace, cfg, options = {}) {
  const map = new Map()
  const add = (absPath, reason) => {
    if (typeof absPath !== 'string' || absPath === '') return
    const abs = path.resolve(absPath)
    if (!isInside(workspace, abs)) return
    const key = pathKey(abs)
    const existing = map.get(key)
    if (existing) {
      if (!existing.reasons.has(reason)) existing.reasons.add(reason)
      return
    }
    map.set(key, {
      key,
      abs,
      rel: toPosix(path.relative(workspace, abs)),
      reasons: new Set([reason]),
    })
  }
  if (Array.isArray(options.extraProtections)) {
    for (const entry of options.extraProtections) {
      if (typeof entry === 'string') add(path.resolve(workspace, entry), 'session-deliverable')
      else if (entry && typeof entry.path === 'string') add(path.resolve(workspace, entry.path), entry.reason || 'session-deliverable')
    }
  }
  if (typeof options.profileDir === 'string' && options.profileDir !== '') {
    await collectPackageReferences(workspace, path.join(options.profileDir, 'package.json'), 'profile-dependency', add)
  }
  // Workspace manifests can also pin a tarball or package under .tmp.
  await collectPackageReferences(workspace, path.join(workspace, 'package.json'), 'package-reference', add)
  try {
    const entries = await fs.readdir(workspace, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue
      if (entry.name.startsWith('.') || SKIP_WALK_NAMES.has(entry.name)) continue
      await collectPackageReferences(workspace, path.join(workspace, entry.name, 'package.json'), 'package-reference', add)
    }
  } catch {
    // Best-effort supplemental protection; missing/unreadable child manifests are ignored.
  }
  return map
}

async function analyzeTree(workspace, relPath, patternMatchers, warningSink) {
  const abs = toAbs(workspace, relPath)
  let base
  try {
    base = await fs.lstat(abs)
  } catch (error) {
    if (isMissing(error)) {
      warningSink?.(`vanished:${relPath}`)
      return undefined
    }
    warningSink?.(`unreadable:${relPath}`)
    return undefined
  }
  const result = {
    bytes: 0,
    fileCount: 0,
    dirCount: 0,
    newestMtimeMs: -Infinity,
    oldestMtimeMs: Infinity,
    itemType: base.isSymbolicLink() ? 'symlink' : base.isDirectory() ? 'directory' : 'file',
    hasGit: false,
    incomplete: false,
    matchedPatterns: [],
  }
  const noteMatch = (rel) => {
    if (patternMatchers.length === 0) return
    for (const matcher of patternMatchers) {
      if (matcher.test(rel)) {
        if (!result.matchedPatterns.includes(matcher.pattern)) result.matchedPatterns.push(matcher.pattern)
        break
      }
    }
  }
  const includeFileTime = (mtimeMs) => {
    if (mtimeMs > result.newestMtimeMs) result.newestMtimeMs = mtimeMs
    if (mtimeMs < result.oldestMtimeMs) result.oldestMtimeMs = mtimeMs
  }
  noteMatch(relPath)
  if (!base.isDirectory() || base.isSymbolicLink()) {
    result.fileCount = 1
    result.bytes = base.size
    result.newestMtimeMs = base.mtimeMs
    result.oldestMtimeMs = base.mtimeMs
    return result
  }
  const stack = [{ abs, rel: relPath }]
  while (stack.length > 0) {
    const current = stack.pop()
    let entries
    try {
      entries = await fs.readdir(current.abs, { withFileTypes: true })
    } catch {
      result.incomplete = true
      continue
    }
    for (const entry of entries) {
      const childAbs = path.join(current.abs, entry.name)
      const childRel = current.rel + '/' + entry.name
      let st
      try {
        st = await fs.lstat(childAbs)
      } catch {
        result.incomplete = true
        continue
      }
      noteMatch(childRel)
      if (entry.name === '.git') result.hasGit = true
      if (st.isSymbolicLink()) {
        result.fileCount += 1
        result.bytes += st.size
        includeFileTime(st.mtimeMs)
      } else if (st.isDirectory()) {
        result.dirCount += 1
        stack.push({ abs: childAbs, rel: childRel })
      } else {
        result.fileCount += 1
        result.bytes += st.size
        includeFileTime(st.mtimeMs)
      }
    }
  }
  if (!Number.isFinite(result.newestMtimeMs)) {
    // An empty or unreadable directory inherits its own timestamp.
    result.newestMtimeMs = base.mtimeMs
    result.oldestMtimeMs = base.mtimeMs
  }
  return result
}

async function collectCandidates(workspace, cfg, warnings) {
  const raw = []
  const seen = new Set()
  const scratchRoots = cfg.scratchRoots
  const warn = (message) => {
    if (warnings.length < MAX_SCAN_WARNINGS && !warnings.includes(message)) warnings.push(message)
  }
  const addRaw = (relPath, kind) => {
    if (seen.has(relPath)) return
    seen.add(relPath)
    raw.push({ relPath, kind })
  }
  for (const rootRel of scratchRoots) {
    const abs = toAbs(workspace, rootRel)
    let st
    try {
      st = await fs.lstat(abs)
    } catch (error) {
      if (isMissing(error)) continue
      warn(`unreadable:${rootRel}`)
      continue
    }
    if (st.isSymbolicLink()) {
      warn(`skipped-link:${rootRel}`)
      continue
    }
    if (!st.isDirectory()) continue
    let entries
    try {
      entries = await fs.readdir(abs, { withFileTypes: true })
    } catch {
      warn(`unreadable:${rootRel}`)
      continue
    }
    for (const entry of entries) {
      if (entry.name === '.git' || entry.name === STATE_DIR_NAME) continue
      addRaw(rootRel + '/' + entry.name, 'scratch')
    }
  }
  const cacheNames = new Set(cfg.cacheDirNames)
  if (cfg.includeDependencyDirs) cacheNames.add('node_modules')
  const stack = [{ abs: workspace, rel: '', depth: 0 }]
  const isUnderScratch = (rel) => scratchRoots.some((root) => rel === root || rel.startsWith(root + '/'))
  while (stack.length > 0) {
    const current = stack.pop()
    let entries
    try {
      entries = await fs.readdir(current.abs, { withFileTypes: true })
    } catch {
      if (current.rel !== '') warn(`unreadable:${current.rel}`)
      continue
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue
      const rel = current.rel === '' ? entry.name : current.rel + '/' + entry.name
      if (isUnderScratch(rel)) continue
      if (entry.name === '.git' || entry.name === STATE_DIR_NAME) continue
      if (cacheNames.has(entry.name)) {
        addRaw(rel, 'cache')
        continue
      }
      if (SKIP_WALK_NAMES.has(entry.name)) continue
      if (current.depth + 1 >= MAX_CACHE_DEPTH) continue
      stack.push({ abs: path.join(current.abs, entry.name), rel, depth: current.depth + 1 })
    }
  }
  return raw
}

function matchesKeep(rel, keepSet) {
  for (const keep of keepSet) {
    if (rel === keep || rel.startsWith(keep + '/') || keep.startsWith(rel + '/')) return keep
  }
  return undefined
}

function endpointReasons(protectedFiles, itemKey, itemAbs, sep) {
  const reasons = []
  for (const entry of protectedFiles.values()) {
    if (entry.key === itemKey || entry.key.startsWith(itemKey + sep) || itemKey.startsWith(entry.key + sep)) {
      for (const reason of entry.reasons) {
        if (!reasons.includes(reason)) reasons.push(reason)
        if (reasons.length >= 4) return reasons
      }
    }
  }
  return reasons
}

async function readTrashBatches(workspace, cfg, now) {
  const root = trashRoot(workspace)
  let entries
  try {
    entries = await fs.readdir(root, { withFileTypes: true })
  } catch (error) {
    if (isMissing(error)) return []
    throw error
  }
  const batches = []
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || !BATCH_ID_RE.test(entry.name)) continue
    const dir = path.join(root, entry.name)
    const manifestFile = path.join(dir, 'manifest.json')
    let manifest
    try {
      manifest = JSON.parse(await fs.readFile(manifestFile, 'utf8'))
    } catch (error) {
      if (isMissing(error)) {
        let st
        try {
          st = await fs.lstat(dir)
        } catch {
          continue
        }
        const analysis = await analyzeTree(workspace, toPosix(path.relative(workspace, dir)), [], undefined)
        const createdAt = st.mtimeMs
        batches.push({
          batchId: entry.name,
          createdAt,
          bytes: analysis?.bytes ?? 0,
          items: [],
          itemCount: 0,
          complete: false,
          unreadable: true,
          expiresAt: createdAt + cfg.trashRetentionDays * 86400000,
          expired: now >= createdAt + cfg.trashRetentionDays * 86400000,
        })
      }
      continue
    }
    const createdAt = Number.isFinite(manifest?.createdAt) ? manifest.createdAt : 0
    const items = Array.isArray(manifest?.entries) ? manifest.entries : []
    const bytes = items.reduce((sum, item) => sum + (Number.isFinite(item.bytes) ? item.bytes : 0), 0)
    const expiresAt = createdAt + cfg.trashRetentionDays * 86400000
    batches.push({
      batchId: entry.name,
      createdAt,
      bytes,
      items,
      itemCount: items.length,
      complete: manifest?.complete === true,
      unreadable: false,
      expiresAt,
      expired: now >= expiresAt,
    })
  }
  batches.sort((a, b) => b.createdAt - a.createdAt)
  return batches
}

function publicBatch(batch) {
  return {
    batchId: batch.batchId,
    createdAt: new Date(batch.createdAt).toISOString(),
    expiresAt: new Date(batch.expiresAt).toISOString(),
    bytes: batch.bytes,
    itemCount: batch.itemCount,
    expired: batch.expired,
    complete: batch.complete,
    unreadable: batch.unreadable,
    items: batch.items.map((item) => ({
      relPath: item.relPath,
      itemType: item.itemType,
      bytes: item.bytes,
    })),
  }
}

/**
 * Read-only workspace scan. No directory or state file is created.
 */
export async function scanWorkspace(workspace, cfgInput = DEFAULT_CONFIG, options = {}) {
  const cfg = normalizeConfig(cfgInput)
  const realWorkspace = await assertRealWorkspace(workspace)
  const now = Number.isFinite(options.now) ? options.now : Date.now()
  const warnings = []
  const { state, warning: stateWarning } = await readState(realWorkspace)
  if (stateWarning) warnings.push(stateWarning)
  const keepSet = new Set(state.keep)
  const protectedFiles = await collectProtectedFiles(realWorkspace, cfg, options)
  const patternMatchers = cfg.protectedPaths.map((pattern) => ({ pattern, test: compilePattern(pattern) }))
  const raw = await collectCandidates(realWorkspace, cfg, warnings)
  const items = []
  const sep = path.sep
  for (const candidate of raw) {
    if (options.signal?.aborted) throw new Error('scan aborted')
    const analysis = await analyzeTree(realWorkspace, candidate.relPath, patternMatchers, (message) => {
      if (warnings.length < MAX_SCAN_WARNINGS && !warnings.includes(message)) warnings.push(message)
    })
    if (analysis === undefined) continue
    const abs = toAbs(realWorkspace, candidate.relPath)
    const key = pathKey(abs)
    const reasons = []
    if (analysis.itemType === 'symlink') reasons.push('symlink-or-junction')
    if (analysis.hasGit) reasons.push('git-repository')
    if (analysis.incomplete) reasons.push('unreadable-or-changing')
    for (const pattern of analysis.matchedPatterns) reasons.push(`pattern:${pattern}`)
    const pinnedBy = matchesKeep(candidate.relPath, keepSet)
    if (pinnedBy !== undefined) reasons.push(`pinned:${pinnedBy}`)
    for (const reason of endpointReasons(protectedFiles, key, abs, sep)) {
      if (!reasons.includes(reason)) reasons.push(reason)
    }
    const ageHours = Math.max(0, (now - analysis.newestMtimeMs) / 3600000)
    const item = {
      id: stableId(candidate.relPath),
      relPath: candidate.relPath,
      name: path.posix.basename(candidate.relPath),
      kind: candidate.kind,
      itemType: analysis.itemType,
      bytes: analysis.bytes,
      fileCount: analysis.fileCount,
      dirCount: analysis.dirCount,
      newestMtimeMs: analysis.newestMtimeMs,
      ageHours: Math.round(ageHours * 10) / 10,
      young: ageHours < cfg.minAgeHours,
      protectedReasons: [...new Set(reasons)],
      pinnedBy: pinnedBy ?? null,
      canUnprotect: pinnedBy !== undefined,
      eligible: reasons.length === 0,
      autoEligible: reasons.length === 0 && ageHours >= cfg.minAgeHours,
    }
    items.push(item)
  }
  items.sort((a, b) => b.bytes - a.bytes || b.newestMtimeMs - a.newestMtimeMs || a.relPath.localeCompare(b.relPath))
  const summary = {
    itemCount: items.length,
    totalBytes: items.reduce((sum, item) => sum + item.bytes, 0),
    totalFiles: items.reduce((sum, item) => sum + item.fileCount, 0),
    eligibleCount: items.filter((item) => item.eligible).length,
    eligibleBytes: items.reduce((sum, item) => sum + (item.eligible ? item.bytes : 0), 0),
    autoEligibleCount: items.filter((item) => item.autoEligible).length,
    autoEligibleBytes: items.reduce((sum, item) => sum + (item.autoEligible ? item.bytes : 0), 0),
    protectedCount: items.filter((item) => item.protectedReasons.length > 0).length,
    youngCount: items.filter((item) => item.young).length,
    scratchBytes: items.reduce((sum, item) => sum + (item.kind === 'scratch' ? item.bytes : 0), 0),
    cacheBytes: items.reduce((sum, item) => sum + (item.kind === 'cache' ? item.bytes : 0), 0),
  }
  const batches = await readTrashBatches(realWorkspace, cfg, now)
  const trash = {
    batchCount: batches.length,
    itemCount: batches.reduce((sum, batch) => sum + batch.itemCount, 0),
    bytes: batches.reduce((sum, batch) => sum + batch.bytes, 0),
  }
  return {
    workspace: realWorkspace,
    scannedAt: new Date(now).toISOString(),
    config: cfg,
    summary: { ...summary, trash },
    trash: batches.map(publicBatch),
    items,
    keep: state.keep,
    warnings: warnings.slice(0, MAX_SCAN_WARNINGS),
  }
}

async function ensureSafeTarget(workspace, relPath) {
  const normalized = normalizeRelInput(relPath)
  if (normalized === STATE_DIR_NAME || normalized.startsWith(STATE_DIR_NAME + '/')) throw new Error('protected state path')
  if (normalized === '.git' || normalized.startsWith('.git/')) throw new Error('protected git path')
  const abs = toAbs(workspace, normalized)
  if (!isInside(workspace, abs)) throw new Error('path escapes workspace')
  const parent = path.dirname(abs)
  let parentReal
  try {
    parentReal = await fs.realpath(parent)
  } catch {
    throw new Error('parent directory is unavailable')
  }
  if (!isInsideOrEqual(workspace, parentReal)) throw new Error('parent escapes workspace')
  const baseReal = await fs.lstat(abs)
  return { abs, normalized, stat: baseReal }
}

async function movePath(src, dst) {
  await fs.mkdir(path.dirname(dst), { recursive: true })
  try {
    await fs.rename(src, dst)
  } catch (error) {
    if (error.code !== 'EXDEV') throw error
    await fs.cp(src, dst, { recursive: true, verbatimSymlinks: true, force: false, errorOnExist: true })
    await fs.rm(src, { recursive: true, force: true })
  }
}

function makeBatchId(date) {
  const iso = new Date(date).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
  return `${iso}-${randomBytes(3).toString('hex')}`
}

async function writeManifest(batchDir, manifest) {
  await fs.mkdir(batchDir, { recursive: true })
  await atomicWrite(path.join(batchDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
}

/**
 * Move confirmed, unprotected candidates into the workspace recycle bin.
 * Disk space is reclaimed when a batch is purged or expires.
 */
export async function cleanWorkspace(workspace, request = {}, cfgInput = DEFAULT_CONFIG, options = {}) {
  if (request.confirm !== true) throw new Error('confirm: true is required to move files into the recycle bin')
  if (!Array.isArray(request.itemIds) || request.itemIds.length === 0) throw new Error('itemIds must contain at least one scanned item id')
  const ids = [...new Set(request.itemIds.filter((id) => typeof id === 'string' && id.length > 0))]
  if (ids.length === 0) throw new Error('itemIds must contain at least one scanned item id')
  if (ids.length > 5000) throw new Error('too many items in one cleanup')
  const cfg = normalizeConfig(cfgInput)
  const realWorkspace = await assertRealWorkspace(workspace)
  const now = Number.isFinite(options.now) ? options.now : Date.now()
  const scan = await scanWorkspace(realWorkspace, cfg, { ...options, now })
  const byId = new Map(scan.items.map((item) => [item.id, item]))
  const candidates = []
  const errors = []
  for (const id of ids) {
    const item = byId.get(id)
    if (!item) {
      errors.push({ id, relPath: null, reason: 'not-found-or-no-longer-a-candidate' })
      continue
    }
    if (item.protectedReasons.length > 0) {
      errors.push({ id, relPath: item.relPath, reason: 'protected:' + item.protectedReasons.join(',') })
      continue
    }
    if (item.young && request.includeYoung !== true) {
      errors.push({ id, relPath: item.relPath, reason: 'within-grace-period' })
      continue
    }
    candidates.push(item)
  }
  if (candidates.length === 0) {
    return { ok: false, workspace: realWorkspace, batchId: null, moved: [], errors, quarantinedBytes: 0, quarantinedItems: 0, reclaimedBytes: 0 }
  }
  const batchId = makeBatchId(now)
  const batchDir = path.join(trashRoot(realWorkspace), batchId)
  const payloadDir = path.join(batchDir, 'payload')
  await fs.mkdir(payloadDir, { recursive: true })
  const manifest = { version: 1, batchId, createdAt: now, complete: false, entries: [] }
  await writeManifest(batchDir, manifest)
  const moved = []
  let entryIndex = 0
  for (const item of candidates) {
    if (options.signal?.aborted) {
      errors.push({ id: item.id, relPath: item.relPath, reason: 'aborted' })
      break
    }
    let target
    try {
      target = await ensureSafeTarget(realWorkspace, item.relPath)
    } catch (error) {
      errors.push({ id: item.id, relPath: item.relPath, reason: error.message })
      continue
    }
    const payloadRel = `payload/${String(entryIndex).padStart(3, '0')}`
    const payloadAbs = path.join(batchDir, ...payloadRel.split('/'))
    try {
      await movePath(target.abs, payloadAbs)
    } catch (error) {
      errors.push({ id: item.id, relPath: item.relPath, reason: `move-failed:${error.code || error.message}` })
      continue
    }
    entryIndex += 1
    const entry = {
      id: item.id,
      relPath: item.relPath,
      payload: payloadRel,
      itemType: item.itemType,
      kind: item.kind,
      bytes: item.bytes,
      fileCount: item.fileCount,
    }
    manifest.entries.push(entry)
    moved.push({ id: item.id, relPath: item.relPath, bytes: item.bytes, itemType: item.itemType })
    try {
      await writeManifest(batchDir, manifest)
    } catch {
      // The final manifest write below is authoritative.
    }
    // Remove an emptied configured scratch root, but never touch non-empty roots.
    if (item.kind === 'scratch') {
      const rootRel = cfg.scratchRoots.find((root) => item.relPath === root || item.relPath.startsWith(root + '/'))
      if (rootRel !== undefined && item.relPath.split('/').length === rootRel.split('/').length + 1) {
        try {
          const rootAbs = toAbs(realWorkspace, rootRel)
          const remaining = await fs.readdir(rootAbs)
          if (remaining.length === 0) await fs.rmdir(rootAbs)
        } catch {
          // Leaves an empty root in place when it is busy or not empty.
        }
      }
    }
  }
  manifest.complete = true
  await writeManifest(batchDir, manifest)
  if (moved.length === 0) {
    await fs.rm(batchDir, { recursive: true, force: true })
    return { ok: false, workspace: realWorkspace, batchId: null, moved: [], errors, quarantinedBytes: 0, quarantinedItems: 0, reclaimedBytes: 0 }
  }
  await pruneEmptyDirs(path.dirname(batchDir), path.dirname(path.dirname(batchDir)))
  return {
    ok: true,
    workspace: realWorkspace,
    batchId,
    moved,
    errors,
    quarantinedBytes: moved.reduce((sum, item) => sum + item.bytes, 0),
    quarantinedItems: moved.length,
    reclaimedBytes: 0,
    expiresAt: new Date(now + cfg.trashRetentionDays * 86400000).toISOString(),
  }
}

async function pruneEmptyDirs(dir, stopAt) {
  let current = dir
  while (current !== stopAt && isInsideOrEqual(stopAt, current)) {
    try {
      const entries = await fs.readdir(current)
      if (entries.length > 0) break
      await fs.rmdir(current)
    } catch {
      break
    }
    current = path.dirname(current)
  }
}

/** Restore a previously quarantined batch without overwriting existing files. */
export async function restoreBatch(workspace, batchId, options = {}) {
  if (typeof batchId !== 'string' || !BATCH_ID_RE.test(batchId)) throw new TypeError('invalid batchId')
  const realWorkspace = await assertRealWorkspace(workspace)
  const batchDir = path.join(trashRoot(realWorkspace), batchId)
  const manifestFile = path.join(batchDir, 'manifest.json')
  let manifest
  try {
    manifest = JSON.parse(await fs.readFile(manifestFile, 'utf8'))
  } catch {
    return { ok: false, batchId, restored: [], conflicts: [{ relPath: null, reason: 'manifest-unreadable' }] }
  }
  const entries = Array.isArray(manifest.entries) ? manifest.entries : []
  const restored = []
  const conflicts = []
  const remaining = []
  for (const entry of entries) {
    if (options.signal?.aborted) {
      remaining.push(entry)
      continue
    }
    let relPath
    try {
      relPath = normalizeRelInput(entry.relPath)
    } catch {
      conflicts.push({ relPath: entry.relPath, reason: 'invalid-original-path' })
      remaining.push(entry)
      continue
    }
    const target = path.join(realWorkspace, ...relPath.split('/'))
    const payload = path.join(batchDir, ...String(entry.payload || '').split('/'))
    if (!isInside(realWorkspace, target) || !isInside(batchDir, payload)) {
      conflicts.push({ relPath, reason: 'path-validation-failed' })
      remaining.push(entry)
      continue
    }
    const payloadStat = await lstatIfExists(payload)
    if (payloadStat === undefined) {
      conflicts.push({ relPath, reason: 'payload-missing' })
      continue
    }
    const exists = await lstatIfExists(target)
    if (exists !== undefined) {
      conflicts.push({ relPath, reason: 'target-exists' })
      remaining.push(entry)
      continue
    }
    try {
      await fs.mkdir(path.dirname(target), { recursive: true })
      await movePath(payload, target)
      restored.push({ relPath, bytes: entry.bytes })
    } catch (error) {
      conflicts.push({ relPath, reason: `restore-failed:${error.code || error.message}` })
      remaining.push(entry)
    }
  }
  if (remaining.length === 0) {
    await fs.rm(batchDir, { recursive: true, force: true })
  } else {
    manifest.entries = remaining
    await writeManifest(batchDir, manifest)
  }
  return {
    ok: restored.length > 0 && conflicts.length === 0,
    batchId,
    restored,
    conflicts,
  }
}

/**
 * Permanently delete selected recycle-bin batches. Requires explicit confirm.
 */
export async function purgeTrash(workspace, request = {}, cfgInput = DEFAULT_CONFIG, options = {}) {
  if (request.confirm !== true) throw new Error('confirm: true is required to permanently delete trash')
  const cfg = normalizeConfig(cfgInput)
  const realWorkspace = await assertRealWorkspace(workspace)
  const now = Number.isFinite(options.now) ? options.now : Date.now()
  const batches = await readTrashBatches(realWorkspace, cfg, now)
  const wantedIds = Array.isArray(request.batchIds)
    ? [...new Set(request.batchIds.filter((id) => typeof id === 'string' && id.length > 0))]
    : []
  let selected
  if (wantedIds.length > 0) {
    selected = batches.filter((batch) => wantedIds.includes(batch.batchId))
  } else if (request.all === true) {
    selected = batches
  } else {
    const days = request.olderThanDays === undefined ? cfg.trashRetentionDays : Number(request.olderThanDays)
    if (!Number.isFinite(days) || days < 0) throw new TypeError('olderThanDays must be a non-negative number')
    const cutoff = now - days * 86400000
    selected = batches.filter((batch) => batch.createdAt <= cutoff)
  }
  if (wantedIds.length > 0 && selected.length !== wantedIds.length) {
    const found = new Set(selected.map((batch) => batch.batchId))
    const missing = wantedIds.filter((id) => !found.has(id))
    throw new Error('unknown batchId: ' + missing.join(', '))
  }
  const removed = []
  for (const batch of selected) {
    if (!BATCH_ID_RE.test(batch.batchId)) continue
    const dir = path.join(trashRoot(realWorkspace), batch.batchId)
    if (!isInside(trashRoot(realWorkspace), dir)) continue
    await fs.rm(dir, { recursive: true, force: true })
    removed.push({ batchId: batch.batchId, bytes: batch.bytes, itemCount: batch.itemCount })
  }
  return {
    ok: true,
    removed,
    removedBatches: removed.length,
    reclaimedBytes: removed.reduce((sum, batch) => sum + batch.bytes, 0),
  }
}

export async function listTrash(workspace, cfgInput = DEFAULT_CONFIG, options = {}) {
  const cfg = normalizeConfig(cfgInput)
  const realWorkspace = await assertRealWorkspace(workspace)
  const now = Number.isFinite(options.now) ? options.now : Date.now()
  const batches = await readTrashBatches(realWorkspace, cfg, now)
  return { workspace: realWorkspace, trash: batches.map(publicBatch) }
}

export async function purgeExpiredTrash(workspace, cfgInput = DEFAULT_CONFIG, options = {}) {
  const cfg = normalizeConfig(cfgInput)
  return purgeTrash(workspace, { confirm: true, olderThanDays: cfg.trashRetentionDays }, cfg, options)
}

export async function autoCleanWorkspace(workspace, cfgInput = DEFAULT_CONFIG, options = {}) {
  const cfg = normalizeConfig(cfgInput)
  const now = Number.isFinite(options.now) ? options.now : Date.now()
  const scan = await scanWorkspace(workspace, cfg, { ...options, now })
  const ids = scan.items.filter((item) => item.autoEligible).map((item) => item.id)
  if (ids.length === 0) {
    return { ok: true, workspace: scan.workspace, batchId: null, moved: [], errors: [], quarantinedBytes: 0, quarantinedItems: 0, reclaimedBytes: 0 }
  }
  return cleanWorkspace(scan.workspace, { confirm: true, itemIds: ids, includeYoung: false }, cfg, { ...options, now })
}

/** Pin one workspace-relative path (file or directory) so scans protect it and its ancestors. */
export async function protectPath(workspace, relPath) {
  const realWorkspace = await assertRealWorkspace(workspace)
  const normalized = normalizeRelInput(relPath)
  const { state } = await readState(realWorkspace)
  const abs = toAbs(realWorkspace, normalized)
  const st = await lstatIfExists(abs)
  if (st === undefined) throw new Error('path does not exist in this workspace')
  if (!state.keep.includes(normalized)) state.keep.push(normalized)
  state.keep.sort()
  await writeState(realWorkspace, state)
  return { ok: true, workspace: realWorkspace, keep: state.keep }
}

/** Remove a pin previously added through protectPath. */
export async function unprotectPath(workspace, relPath) {
  const realWorkspace = await assertRealWorkspace(workspace)
  const normalized = normalizeRelInput(relPath)
  const { state } = await readState(realWorkspace)
  const before = state.keep.length
  state.keep = state.keep.filter((entry) => entry !== normalized)
  if (state.keep.length !== before) await writeState(realWorkspace, state)
  return { ok: true, workspace: realWorkspace, keep: state.keep, removed: state.keep.length !== before }
}
