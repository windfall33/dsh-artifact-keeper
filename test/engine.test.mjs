import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  autoCleanWorkspace,
  cleanWorkspace,
  listTrash,
  normalizeConfig,
  protectPath,
  purgeExpiredTrash,
  purgeTrash,
  restoreBatch,
  scanWorkspace,
  unprotectPath,
} from '../lib/engine.js'

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SANDBOX = path.join(PLUGIN_ROOT, '.test-tmp', 'engine')
const NOW = Date.UTC(2026, 11, 18, 10, 0, 0)
const DAY = 86400000
const HOUR = 3600000
let counter = 0

before(async () => {
  await fs.rm(SANDBOX, { recursive: true, force: true })
  await fs.mkdir(SANDBOX, { recursive: true })
})

after(async () => {
  await fs.rm(SANDBOX, { recursive: true, force: true })
})

async function makeWorkspace(label) {
  counter += 1
  const dir = path.join(SANDBOX, `${label}-${counter}`)
  await fs.mkdir(dir, { recursive: true })
  return dir
}

async function writeFile(workspace, rel, content, mtimeMs) {
  const abs = path.join(workspace, ...rel.split('/'))
  await fs.mkdir(path.dirname(abs), { recursive: true })
  await fs.writeFile(abs, content)
  if (mtimeMs !== undefined) await fs.utimes(abs, new Date(mtimeMs), new Date(mtimeMs))
  return abs
}

async function exists(workspace, rel) {
  try {
    await fs.lstat(path.join(workspace, ...rel.split('/')))
    return true
  } catch {
    return false
  }
}

async function scanOf(workspace, extra = {}) {
  return scanWorkspace(workspace, extra.config || {}, { now: extra.now ?? NOW, ...extra.options })
}

function byPath(scan) {
  return new Map(scan.items.map((item) => [item.relPath, item]))
}

test('scans scratch children and cache directories without descending into ignored trees', async () => {
  const ws = await makeWorkspace('scan')
  const old = NOW - 5 * DAY
  await writeFile(ws, '.tmp/old.bin', '0123456789', old)
  await writeFile(ws, '.tmp/young.txt', 'new', NOW - HOUR)
  await writeFile(ws, '.tmp/project/.git/HEAD', 'ref: refs/heads/main\n', old)
  await writeFile(ws, 'app/__pycache__/x.pyc', 'abc', old)
  await writeFile(ws, 'app/.git/config', '[core]\n', old)
  await writeFile(ws, '.git/objects/xx', 'git', old)
  await writeFile(ws, '.artifact-keeper/state.json', '{"version":1,"keep":[]}', old)
  await writeFile(ws, '.cache/web/blob', '12345', old)
  await writeFile(ws, 'src/node_modules/pkg/.cache/blob', 'skip', old)
  await writeFile(ws, 'docs/__pycache__/doc.pyc', 'zz', NOW - 2 * HOUR)
  const scan = await scanOf(ws, { config: { minAgeHours: 24 } })
  const items = byPath(scan)

  assert.equal(scan.workspace, await fs.realpath(ws))
  assert.equal(items.has('.tmp/old.bin'), true)
  assert.equal(items.get('.tmp/old.bin').bytes, 10)
  assert.equal(items.get('.tmp/old.bin').young, false)
  assert.equal(items.get('.tmp/old.bin').eligible, true)
  assert.equal(items.get('.tmp/young.txt').young, true)
  assert.equal(items.get('.tmp/young.txt').autoEligible, false)
  assert.deepEqual(items.get('.tmp/project').protectedReasons, ['git-repository'])
  assert.equal(items.has('.tmp/project/.git/HEAD'), false)
  assert.equal(items.get('app/__pycache__').kind, 'cache')
  assert.equal(items.get('app/__pycache__').bytes, 3)
  assert.equal(items.get('docs/__pycache__').young, true)
  assert.equal(items.has('src/node_modules/pkg/.cache'), false)
  assert.equal(items.has('.cache'), true)
  assert.equal(items.get('.cache').bytes, 5)
  assert.equal(items.has('.git'), false)
  assert.equal(items.has('.artifact-keeper'), false)
  assert.equal(scan.summary.itemCount, 6)
  assert.equal(scan.summary.totalBytes, 10 + 3 + 21 + 5 + 3 + 2)
  assert.equal(scan.summary.protectedCount, 1)
  assert.equal(scan.summary.youngCount, 2)
})

test('protects patterns, pins, profile package references, and session deliverables', async () => {
  const ws = await makeWorkspace('protect')
  const old = NOW - 10 * DAY
  const profile = path.join(SANDBOX, 'profile-' + counter)
  const tgz = await writeFile(ws, '.tmp/dsh-ops-0.5.9.tgz', 'tarball', old)
  await writeFile(ws, '.tmp/bundle/result.final', 'final-result', old)
  await writeFile(ws, '.tmp/pinned/secret.txt', 'keep-me', old)
  await writeFile(ws, '.tmp/docs/report.pdf', 'deliverable', old)
  await fs.mkdir(profile, { recursive: true })
  await fs.writeFile(
    path.join(profile, 'package.json'),
    JSON.stringify({ dependencies: { 'dsh-ops': 'file:' + tgz.replaceAll('\\', '/') } }),
  )
  await protectPath(ws, '.tmp/pinned/secret.txt')
  const scan = await scanWorkspace(ws, { protectedPaths: ['**/*.final'] }, {
    now: NOW,
    profileDir: profile,
    extraProtections: [{ path: '.tmp/docs/report.pdf', reason: 'session-deliverable' }],
  })
  const items = byPath(scan)

  assert.equal(items.get('.tmp/bundle').protectedReasons.includes('pattern:**/*.final'), true)
  assert.equal(items.get('.tmp/pinned').protectedReasons.includes('pinned:.tmp/pinned/secret.txt'), true)
  assert.equal(items.get('.tmp/pinned').pinnedBy, '.tmp/pinned/secret.txt')
  assert.equal(items.get('.tmp/dsh-ops-0.5.9.tgz').protectedReasons.includes('profile-dependency:dsh-ops'), true)
  assert.equal(items.get('.tmp/docs').protectedReasons.includes('session-deliverable'), true)
  for (const item of items.values()) assert.equal(item.eligible, false)

  const clean = await cleanWorkspace(ws, {
    confirm: true,
    itemIds: [...items.values()].map((item) => item.id),
    includeYoung: true,
  }, { protectedPaths: ['**/*.final'] }, { now: NOW, profileDir: profile, extraProtections: [{ path: '.tmp/docs/report.pdf', reason: 'session-deliverable' }] })
  assert.equal(clean.ok, false)
  assert.equal(clean.moved.length, 0)
  assert.equal(await exists(ws, '.tmp/dsh-ops-0.5.9.tgz'), true)
  assert.equal(await exists(ws, '.tmp/docs/report.pdf'), true)

  await unprotectPath(ws, '.tmp/pinned/secret.txt')
  const afterUnpin = await scanOf(ws)
  assert.equal(byPath(afterUnpin).get('.tmp/pinned').pinnedBy, null)
})

test('moves confirmed items to trash, supports restore, and permanently purges', async () => {
  const ws = await makeWorkspace('clean')
  const old = NOW - 4 * DAY
  await writeFile(ws, '.tmp/foo/file.txt', '01234567890123456789', old)
  await writeFile(ws, '.tmp/two.txt', '12345', old)
  await writeFile(ws, '.tmp/young.txt', 'fresh', NOW - HOUR)
  const scan = await scanOf(ws, { config: { minAgeHours: 24 } })
  const items = byPath(scan)
  const folderId = items.get('.tmp/foo').id
  const twoId = items.get('.tmp/two.txt').id
  const youngId = items.get('.tmp/young.txt').id

  await assert.rejects(() => cleanWorkspace(ws, { itemIds: [folderId] }, {}, { now: NOW }), /confirm/)
  const missing = await cleanWorkspace(ws, { confirm: true, itemIds: ['deadbeef0000'] }, {}, { now: NOW })
  assert.equal(missing.ok, false)
  assert.equal(missing.errors[0].reason, 'not-found-or-no-longer-a-candidate')

  const first = await cleanWorkspace(ws, { confirm: true, itemIds: [folderId] }, {}, { now: NOW })
  assert.equal(first.ok, true)
  assert.equal(first.quarantinedItems, 1)
  assert.equal(first.quarantinedBytes, 20)
  assert.equal(first.reclaimedBytes, 0)
  assert.equal(await exists(ws, '.tmp/foo'), false)
  assert.equal(await exists(ws, '.tmp/two.txt'), true)

  const youngRefused = await cleanWorkspace(ws, { confirm: true, itemIds: [youngId] }, {}, { now: NOW })
  assert.equal(youngRefused.ok, false)
  assert.equal(youngRefused.errors[0].reason, 'within-grace-period')

  const second = await cleanWorkspace(ws, { confirm: true, itemIds: [twoId, youngId], includeYoung: true }, {}, { now: NOW })
  assert.equal(second.ok, true)
  assert.equal(second.quarantinedItems, 2)
  assert.equal(await exists(ws, '.tmp'), false)

  const listed = await listTrash(ws, {}, { now: NOW })
  assert.equal(listed.trash.length, 2)
  const trashBefore = await scanOf(ws)
  assert.equal(trashBefore.summary.trash.batchCount, 2)
  assert.equal(trashBefore.summary.trash.itemCount, 3)
  assert.equal(trashBefore.summary.trash.bytes, 20 + 5 + 5)

  await assert.rejects(() => purgeTrash(ws, { all: true }, {}, { now: NOW }), /confirm/)
  const purged = await purgeTrash(ws, { confirm: true, batchIds: [first.batchId] }, {}, { now: NOW })
  assert.equal(purged.removedBatches, 1)
  assert.equal(purged.reclaimedBytes, 20)
  assert.equal((await listTrash(ws, {}, { now: NOW })).trash.length, 1)

  const restored = await restoreBatch(ws, second.batchId)
  assert.equal(restored.ok, true)
  assert.equal(restored.restored.length, 2)
  assert.equal(await fs.readFile(path.join(ws, '.tmp/two.txt'), 'utf8'), '12345')
  assert.equal(await fs.readFile(path.join(ws, '.tmp/young.txt'), 'utf8'), 'fresh')
  assert.equal(await exists(ws, '.tmp/foo'), false)
  assert.equal((await listTrash(ws, {}, { now: NOW })).trash.length, 0)
})

test('restore refuses to overwrite an existing target and keeps the payload', async () => {
  const ws = await makeWorkspace('restore-conflict')
  const old = NOW - 5 * DAY
  await writeFile(ws, '.tmp/important.txt', 'old-copy', old)
  const scan = await scanOf(ws)
  const item = scan.items.find((entry) => entry.relPath === '.tmp/important.txt')
  const cleaned = await cleanWorkspace(ws, { confirm: true, itemIds: [item.id] }, {}, { now: NOW })
  await writeFile(ws, '.tmp/important.txt', 'newer-user-file', old)
  const restored = await restoreBatch(ws, cleaned.batchId)
  assert.equal(restored.ok, false)
  assert.equal(restored.restored.length, 0)
  assert.equal(restored.conflicts[0].reason, 'target-exists')
  assert.equal(await fs.readFile(path.join(ws, '.tmp/important.txt'), 'utf8'), 'newer-user-file')
  assert.equal((await listTrash(ws, {}, { now: NOW })).trash.length, 1)
})

test('auto cleanup respects age and protections; expired trash is purged', async () => {
  const ws = await makeWorkspace('auto')
  const old = NOW - 5 * DAY
  await writeFile(ws, '.tmp/old-auto/a.bin', 'aaaa', old)
  await writeFile(ws, '.tmp/new-auto/b.bin', 'bbbb', NOW - HOUR)
  await writeFile(ws, '.tmp/keep-auto/c.bin', 'cccc', old)
  await writeFile(ws, '.cache/blob.bin', 'dddd', old)
  await protectPath(ws, '.tmp/keep-auto/c.bin')
  const result = await autoCleanWorkspace(ws, { minAgeHours: 24 }, { now: NOW })
  assert.equal(result.ok, true)
  assert.equal(result.quarantinedItems, 2)
  assert.equal(await exists(ws, '.tmp/old-auto'), false)
  assert.equal(await exists(ws, '.cache'), false)
  assert.equal(await exists(ws, '.tmp/new-auto/b.bin'), true)
  assert.equal(await exists(ws, '.tmp/keep-auto/c.bin'), true)

  const early = await purgeExpiredTrash(ws, {}, { now: NOW + 1 * DAY })
  assert.equal(early.removedBatches, 0)
  const later = await purgeExpiredTrash(ws, {}, { now: NOW + 8 * DAY })
  assert.equal(later.removedBatches, 1)
  assert.equal(later.reclaimedBytes, 8)
  assert.equal((await listTrash(ws, {}, { now: NOW + 8 * DAY })).trash.length, 0)
})

test('rejects unsafe paths, symlink candidates, and invalid configuration', async () => {
  const ws = await makeWorkspace('safety')
  const old = NOW - 5 * DAY
  await writeFile(ws, '.tmp/regular.txt', 'ok', old)
  let symlinkCreated = false
  try {
    await fs.symlink(path.join(ws, '.tmp/regular.txt'), path.join(ws, '.tmp/link.txt'))
    symlinkCreated = true
  } catch {
    // Some Windows hosts disallow symlink creation without Developer Mode.
  }
  const scan = await scanOf(ws)
  if (symlinkCreated) {
    const link = scan.items.find((item) => item.relPath === '.tmp/link.txt')
    assert.equal(link.itemType, 'symlink')
    assert.deepEqual(link.protectedReasons, ['symlink-or-junction'])
    const result = await cleanWorkspace(ws, { confirm: true, itemIds: [link.id], includeYoung: true }, {}, { now: NOW })
    assert.equal(result.ok, false)
    assert.equal(await exists(ws, '.tmp/regular.txt'), true)
  }
  await assert.rejects(() => protectPath(ws, '../outside'), /inside the workspace/)
  await assert.rejects(() => protectPath(ws, 'D:/Windows/System32'), /workspace-relative/)
  await assert.rejects(() => protectPath(ws, '.artifact-keeper/state.json'), /cannot target/)
  await assert.rejects(() => restoreBatch(ws, '../escape'), /invalid batchId/)
  await assert.rejects(() => purgeTrash(ws, { confirm: true, batchIds: ['../escape'] }, {}, { now: NOW }), /unknown batchId|invalid/)
  assert.throws(() => normalizeConfig({ scratchRoots: ['../outside'] }), /inside the workspace/)
  assert.throws(() => normalizeConfig({ scratchRoots: ['C:/tmp'] }), /inside the workspace/)
  assert.throws(() => normalizeConfig({ cacheDirNames: ['a/b'] }), /single directory name/)
  assert.throws(() => normalizeConfig({ minAgeHours: -1 }), /non-negative/)
  assert.throws(() => normalizeConfig({ protectedPaths: ['../secret'] }), /inside the workspace/)
})

test('scans are read-only and corrupt state does not weaken protection', async () => {
  const ws = await makeWorkspace('readonly')
  const old = NOW - 5 * DAY
  await writeFile(ws, '.tmp/a.txt', 'abc', old)
  const first = await scanOf(ws)
  assert.equal(await exists(ws, '.artifact-keeper'), false)
  assert.equal(first.summary.trash.bytes, 0)
  await writeFile(ws, '.artifact-keeper/state.json', '{not json', old)
  const second = await scanOf(ws)
  assert.equal(second.warnings.includes('state-unreadable'), true)
  assert.equal(second.items[0].eligible, true)
})
