import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  buildCatalogInventory,
  cleanCatalog,
  listCatalogTrash,
  purgeCatalogTrash,
  restoreCatalogBatch,
} from '../lib/catalog.js'

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SANDBOX = path.join(PLUGIN_ROOT, '.test-tmp', 'catalog')
let counter = 0

before(async () => {
  await fs.mkdir(SANDBOX, { recursive: true })
})

after(async () => {
  await fs.rm(SANDBOX, { recursive: true, force: true })
})

async function put(root, rel, content) {
  const abs = path.join(root, ...rel.split('/'))
  await fs.mkdir(path.dirname(abs), { recursive: true })
  await fs.writeFile(abs, content)
  return abs
}

async function exists(abs) {
  try {
    await fs.lstat(abs)
    return true
  } catch {
    return false
  }
}

function projection(id, rows, identity = {}) {
  return {
    version: 7,
    record: {
      identity: {
        formatVersion: 4,
        createdAt: identity.createdAt ?? 1_700_000_000_000,
        cwd: identity.cwd ?? 'D:\\DSH\\daily\\deepseek-harness\\default-workspace',
        isSeeded: false,
        inheritedEventCount: 0,
      },
      rows: {
        title: { ver: 1, seq: 1, val: rows.title ?? null },
        titleInput: { ver: 3, seq: 1, val: rows.titleInput ?? { first: null, count: 0, lastSeq: null } },
        turnOutline: { ver: 2, seq: 1, val: rows.turnOutline ?? { turns: [] } },
        sessionListMetadata: { ver: 1, seq: 1, val: rows.metadata ?? { blank: false, lastPromptAt: null } },
        subagent: { ver: 2, seq: 1, val: rows.subagent ?? {} },
        subagentCatalog: { ver: 6, seq: 1, val: rows.subagentCatalog ?? { inheritedEventCount: 0, head: { values: [] } } },
      },
    },
  }
}

async function makeEnv(label) {
  counter += 1
  const root = path.join(SANDBOX, `${label}-${counter}`)
  const workspace = path.join(root, 'workspace')
  const dshHome = path.join(root, 'home')
  const appDataDir = path.join(root, 'appdata', 'userdata')
  await fs.mkdir(workspace, { recursive: true })
  await fs.mkdir(dshHome, { recursive: true })
  await fs.mkdir(appDataDir, { recursive: true })
  return { root, workspace, dshHome, appDataDir }
}

async function seedProjects(env) {
  await put(env.workspace, 'alpha/README.md', '# Alpha Game\n\nA tiny pixel adventure game built with Godot.\n\n## Play\nDouble click play.\n')
  await put(env.workspace, 'alpha/project.godot', 'config_version=5\n')
  await put(env.workspace, 'alpha/src/main.js', 'console.log("hello")\n')
  await put(env.workspace, 'alpha/node_modules/pkg/index.js', '0123456789')
  await put(env.workspace, 'alpha/.git/config', '[core]\n')
  for (let i = 0; i < 5; i += 1) await put(env.workspace, `beta/shot-${i}.png`, 'image-data')
  await put(env.workspace, 'dsh-artifact-keeper/index.js', 'plugin')
  await put(env.workspace, '.hidden/secret.txt', 'private')
  await put(env.workspace, 'tmp/scratch.txt', 'scratch')
  await put(env.workspace, 'notes.md', 'root file')
  return {
    alphaBytes: Buffer.byteLength('# Alpha Game\n\nA tiny pixel adventure game built with Godot.\n\n## Play\nDouble click play.\n')
      + Buffer.byteLength('config_version=5\n') + Buffer.byteLength('console.log("hello")\n') + 10 + Buffer.byteLength('[core]\n'),
    betaBytes: 5 * Buffer.byteLength('image-data'),
  }
}

async function seedSessions(env) {
  const logs = path.join(env.dshHome, 'sessions', 'ws1')
  const caches = path.join(env.dshHome, 'storages', 'session_projcache', 'sessions')
  const make = (id, rows, identity = {}) => projection(id, rows, { cwd: env.workspace, ...identity })
  const mainId = 'session-main-a'
  await put(logs, `${mainId}/session.v4.jsonl.zstd`, 'M'.repeat(100))
  await put(logs, 'child-1/session.v4.jsonl.zstd', '1'.repeat(50))
  await put(logs, 'child-2/session.v4.jsonl.zstd', '2'.repeat(30))
  await put(logs, 'child-3/session.v4.jsonl.zstd', '3'.repeat(20))
  await put(logs, 'orphan-1/session.v4.jsonl.zstd', 'O'.repeat(40))
  await put(logs, 'session-main-b/session.v4.jsonl.zstd', 'L'.repeat(60))
  await put(logs, 'session-other-ws/session.v4.jsonl.zstd', 'W'.repeat(10))
  await put(logs, 'mnemon-task-v1-abc/session.v4.jsonl.zstd', 'A'.repeat(12))
  await put(logs, 'mnemon-child-x/session.v4.jsonl.zstd', 'AC'.repeat(10))
  await put(logs, 'untracked-log/session.v4.jsonl.zstd', 'U'.repeat(11))
  const mainRows = {
    title: 'Alpha Debug',
    titleInput: { first: { seq: 1, text: 'Help me fix Alpha game boss phase' }, count: 1 },
    turnOutline: {
      turns: [
        { prompt: 'Help me fix Alpha game boss phase', response: 'Check the boss state machine.' },
        { prompt: 'Also explain the shader issue', response: 'The fragment shader uses the wrong UV.' },
      ],
    },
    metadata: { blank: false, lastPromptAt: 2000 },
    subagentCatalog: {
      inheritedEventCount: 0,
      head: { values: [{ childId: 'child-1' }, { childId: 'child-2' }] },
    },
  }
  await put(caches, `${mainId}.json`, JSON.stringify(make(mainId, mainRows, { createdAt: 1000 })))
  await put(caches, 'child-1.json', JSON.stringify(make('child-1', {
    title: 'Child research',
    titleInput: { first: { seq: 1, text: 'Research boss patterns' } },
    subagent: { identity: { mode: 'continuable', label: 'boss-researcher', seq: 0 } },
    subagentCatalog: { inheritedEventCount: 0, head: { values: [{ childId: 'child-3' }] } },
  })))
  await put(caches, 'child-2.json', JSON.stringify(make('child-2', {
    title: 'Child art',
    subagent: { identity: { mode: 'one-shot', label: 'sprite-artist', seq: 0 } },
  })))
  await put(caches, 'child-3.json', JSON.stringify(make('child-3', {
    title: 'Grandchild',
    subagent: { identity: { mode: 'continuable', label: 'grandchild', seq: 0 } },
  })))
  await put(caches, 'orphan-1.json', JSON.stringify(make('orphan-1', {
    title: 'Orphan work',
    subagent: { identity: { mode: 'continuable', label: 'orphan', seq: 0 } },
  })))
  await put(caches, 'session-main-b.json', JSON.stringify(make('session-main-b', {
    title: 'Live Chat',
    titleInput: { first: { seq: 1, text: 'Keep me open' } },
    metadata: { blank: false, lastPromptAt: 3000 },
  }, { createdAt: 1500 })))
  await put(caches, 'mnemon-task-v1-abc.json', JSON.stringify(make('mnemon-task-v1-abc', { title: 'Mnemon · Skills' })))
  await put(caches, 'mnemon-child-x.json', JSON.stringify(make('mnemon-child-x', {
    title: 'Mnemon child',
    subagent: { identity: { mode: 'continuable', label: 'mnemon-child', seq: 0 } },
  })))
  await put(caches, 'untracked-log.json', JSON.stringify(make('untracked-log', {
    title: 'Untracked old leftover',
    subagent: { identity: { mode: 'continuable', label: 'leftover', seq: 0 } },
  })))
  await put(caches, 'session-ghost-only.json', JSON.stringify(make('session-ghost-only', {
    title: 'Projection Without Log',
    titleInput: { first: { seq: 1, text: 'This cache outlived its conversation log' } },
  })))
  await put(caches, 'session-other-ws.json', JSON.stringify(projection('session-other-ws', {
    title: 'Other Workspace Chat',
    titleInput: { first: { seq: 1, text: 'In another workspace' } },
  }, { cwd: path.join(env.root, 'other-workspace') })))
  return { logs, caches, mainId, orphanId: 'orphan-1' }
}

async function seedCaches(env) {
  await put(env.dshHome, 'attachments/v1/objects/aa/original.bin', 'A'.repeat(500))
  await put(env.dshHome, 'cache/attachments/aa/thumb.bin', 'T'.repeat(200))
  await put(env.dshHome, 'cache/dsh-claude-style/theme.css', 'body{}'.repeat(20))
  await put(env.dshHome, 'cache/extra-cache/blob.bin', 'E'.repeat(77))
  await put(env.dshHome, 'dsh-ops/shells/shell-1.log', 'S'.repeat(300))
  await put(env.dshHome, 'storages/session_projcache/sessions/session-a.json', 'P'.repeat(25))
  await put(env.appDataDir, 'Cache/entry.bin', 'C'.repeat(50))
  await put(env.appDataDir, 'Code Cache/js.bin', 'J'.repeat(70))
  await put(env.appDataDir, 'GPUCache/gpu.bin', 'G'.repeat(30))
  await put(env.appDataDir, 'Preferences', '{}')
}

test('lists projects with human-readable titles, summaries, types, and full directory sizes', async () => {
  const env = await makeEnv('projects')
  const sizes = await seedProjects(env)
  const result = await buildCatalogInventory('projects', env)
  const byFolder = new Map(result.items.map((item) => [item.relPath, item]))

  assert.equal(result.items.length, 2)
  assert.equal(byFolder.has('dsh-artifact-keeper'), false)
  assert.equal(byFolder.has('.hidden'), false)
  assert.equal(byFolder.has('tmp'), false)
  const alpha = byFolder.get('alpha')
  assert.equal(alpha.title, 'Alpha Game')
  assert.match(alpha.description, /tiny pixel adventure game/)
  assert.equal(alpha.typeLabel, 'Godot 游戏')
  assert.equal(alpha.bytes, sizes.alphaBytes)
  assert.equal(alpha.pathLabel, 'alpha/')
  assert.equal(alpha.protectedReasons.length, 0)
  const beta = byFolder.get('beta')
  assert.equal(beta.title, 'beta')
  assert.equal(beta.typeLabel, '图片产出')
  assert.equal(beta.bytes, sizes.betaBytes)
  assert.match(beta.description, /图片产出目录：5 张图片/)
  assert.equal(await exists(path.join(env.dshHome, '.artifact-keeper')), false)
})

test('groups main conversations with descendants, protects live sessions, excludes mnemon, and labels previews', async () => {
  const env = await makeEnv('sessions')
  await seedSessions(env)
  env.liveSessionIds = ['session-main-b']
  env.archivedSessionIds = ['session-main-b']
  const result = await buildCatalogInventory('sessions', env)
  const main = result.items.find((item) => item.sessionId === 'session-main-a')
  const live = result.items.find((item) => item.sessionId === 'session-main-b')
  const orphan = result.items.find((item) => item.id === result.items.find((entry) => /未归属/.test(entry.title))?.id)

  assert.ok(main)
  assert.equal(main.title, 'Alpha Debug')
  assert.match(main.description, /首次提问：Help me fix Alpha game boss phase/)
  assert.match(main.description, /最近：Also explain the shader issue/)
  assert.equal(main.meta.subagentCount, 3)
  assert.equal(main.meta.subagentLogCount, 3)
  assert.equal(main.meta.logCount, 4)
  assert.equal(main.entriesCount, 8)
  let expectedMainBytes = 100 + 50 + 30 + 20
  for (const id of ['session-main-a', 'child-1', 'child-2', 'child-3']) {
    expectedMainBytes += (await fs.stat(path.join(env.dshHome, 'storages', 'session_projcache', 'sessions', `${id}.json`))).size
  }
  assert.equal(main.bytes, expectedMainBytes)
  assert.equal(main.protectedReasons.length, 0)
  assert.equal(main.archived, false)
  assert.ok(live)
  assert.deepEqual(live.protectedReasons, ['live-session'])
  assert.equal(live.archived, true)
  assert.equal(result.items.some((item) => item.sessionId === 'session-ghost-only'), false)
  assert.equal(result.items.some((item) => item.sessionId === 'session-other-ws'), false)
  const unfiltered = await buildCatalogInventory('sessions', { ...env, workspace: undefined })
  assert.equal(unfiltered.items.some((item) => item.sessionId === 'session-other-ws'), true)
  assert.equal(unfiltered.items.some((item) => item.sessionId === 'session-ghost-only'), false)
  assert.equal(result.items.some((item) => item.sessionId?.startsWith('mnemon-')), false)
  assert.ok(orphan)
  assert.match(orphan.title, /未归属会话日志/)
  assert.equal(orphan.meta.orphanLogs, 2)
  assert.equal(orphan.typeLabel, '孤立日志组')
  const withCurrent = await buildCatalogInventory('sessions', { ...env, currentSessionId: 'session-main-a' })
  assert.deepEqual(withCurrent.items.find((item) => item.sessionId === 'session-main-a').protectedReasons, ['live-session'])

  env.liveSessionIds = []
  env.liveSessionIds = ['child-3']
  const childLive = await buildCatalogInventory('sessions', env)
  assert.deepEqual(childLive.items.find((item) => item.sessionId === 'session-main-a').protectedReasons, ['live-session'])
})

test('lists global caches by purpose and keeps shared attachments protected', async () => {
  const env = await makeEnv('caches')
  await seedCaches(env)
  const result = await buildCatalogInventory('caches', env)
  const byKey = new Map(result.items.map((item) => [item.key, item]))

  const attachments = byKey.get('user-attachments')
  assert.equal(attachments.protectedReasons.includes('user-attachments'), true)
  assert.equal(attachments.bytes, 500)
  assert.match(attachments.description, /只展示、不可勾选/)
  assert.equal(byKey.get('attachment-cache').bytes, 200)
  assert.equal(byKey.get('theme-cache').bytes, 120)
  assert.equal(byKey.get('cache-extra-cache').bytes, 77)
  assert.equal(byKey.get('ops-shells').bytes, 300)
  assert.equal(byKey.get('session-projcache').bytes, 25)
  assert.equal(byKey.get('desktop-app-caches').bytes, 150)
  assert.equal(byKey.get('desktop-app-caches').typeLabel, '应用缓存')
  assert.equal(result.summary.protectedCount, 1)
  assert.equal(result.summary.cleanableCount, result.items.length - 1)
})

test('moves selected projects to catalog trash, restores without overwrite, and purges only with confirm', async () => {
  const env = await makeEnv('clean-projects')
  await seedProjects(env)
  const inventory = await buildCatalogInventory('projects', env)
  const alpha = inventory.items.find((item) => item.relPath === 'alpha')
  const beta = inventory.items.find((item) => item.relPath === 'beta')

  await assert.rejects(() => cleanCatalog('projects', { itemIds: [alpha.id] }, env), /confirm/)
  const unknown = await cleanCatalog('projects', { confirm: true, itemIds: ['000000000000'] }, env)
  assert.equal(unknown.ok, false)
  assert.equal(unknown.errors[0].reason, 'not-found-or-no-longer-listed')

  const cleaned = await cleanCatalog('projects', { confirm: true, itemIds: [alpha.id] }, env)
  assert.equal(cleaned.ok, true)
  assert.equal(cleaned.store, 'catalog')
  assert.equal(cleaned.quarantinedItems, 1)
  assert.equal(cleaned.reclaimedBytes, 0)
  assert.equal(await exists(path.join(env.workspace, 'alpha')), false)
  assert.equal(await exists(path.join(env.workspace, 'beta')), true)
  assert.equal(await exists(path.join(env.dshHome, '.artifact-keeper', 'trash', cleaned.batchId)), true)

  const listed = await listCatalogTrash(env.dshHome)
  assert.equal(listed.length, 1)
  assert.equal(listed[0].store, 'catalog')
  assert.equal(listed[0].autoPurge, false)
  assert.equal(listed[0].category, 'projects')
  assert.equal(listed[0].itemCount, 1)
  assert.equal(listed[0].items[0].title, 'Alpha Game')

  const restored = await restoreCatalogBatch(env.dshHome, cleaned.batchId)
  assert.equal(restored.ok, true)
  assert.equal(restored.restored.length, 1)
  assert.equal(await fs.readFile(path.join(env.workspace, 'alpha', 'node_modules', 'pkg', 'index.js'), 'utf8'), '0123456789')
  assert.equal((await listCatalogTrash(env.dshHome)).length, 0)

  const second = await cleanCatalog('projects', { confirm: true, itemIds: [beta.id] }, env)
  await put(env.workspace, 'beta/new-file.txt', 'new user work')
  const conflict = await restoreCatalogBatch(env.dshHome, second.batchId)
  assert.equal(conflict.ok, false)
  assert.equal(conflict.conflicts[0].reason, 'target-exists')
  assert.equal(await exists(path.join(env.workspace, 'beta', 'new-file.txt')), true)
  assert.equal((await listCatalogTrash(env.dshHome)).length, 1)

  await assert.rejects(() => purgeCatalogTrash(env.dshHome, { batchIds: [second.batchId] }), /confirm/)
  const purged = await purgeCatalogTrash(env.dshHome, { confirm: true, batchIds: [second.batchId] })
  assert.equal(purged.removedBatches, 1)
  assert.ok(purged.reclaimedBytes > 0)
  assert.equal((await listCatalogTrash(env.dshHome)).length, 0)
})

test('cleans a selected conversation and all its subagent logs, while refusing live sessions and leaving mnemon logs alone', async () => {
  const env = await makeEnv('clean-sessions')
  const seeded = await seedSessions(env)
  env.liveSessionIds = ['session-main-b']
  const inventory = await buildCatalogInventory('sessions', env)
  const main = inventory.items.find((item) => item.sessionId === seeded.mainId)
  const live = inventory.items.find((item) => item.sessionId === 'session-main-b')

  const refused = await cleanCatalog('sessions', { confirm: true, itemIds: [live.id] }, env)
  assert.equal(refused.ok, false)
  assert.equal(refused.errors[0].reason, 'protected:live-session')
  assert.equal(await exists(path.join(seeded.logs, 'session-main-b')), true)

  const cleaned = await cleanCatalog('sessions', { confirm: true, itemIds: [main.id] }, env)
  assert.equal(cleaned.ok, true)
  assert.equal(cleaned.quarantinedItems, 1)
  assert.equal(cleaned.moved[0].title, 'Alpha Debug')
  for (const id of ['session-main-a', 'child-1', 'child-2', 'child-3']) {
    assert.equal(await exists(path.join(seeded.logs, id)), false, `${id} log moved`)
    assert.equal(await exists(path.join(seeded.caches, `${id}.json`)), false, `${id} projection moved`)
  }
  assert.equal(await exists(path.join(seeded.logs, 'orphan-1')), true)
  assert.equal(await exists(path.join(seeded.logs, 'mnemon-task-v1-abc')), true)
  assert.equal(await exists(path.join(seeded.logs, 'mnemon-child-x')), true)
  assert.equal(await exists(path.join(seeded.logs, 'untracked-log')), true)

  const restored = await restoreCatalogBatch(env.dshHome, cleaned.batchId)
  assert.equal(restored.ok, true)
  assert.equal(restored.restored.length, 8)
  assert.equal(await fs.readFile(path.join(seeded.logs, 'child-3', 'session.v4.jsonl.zstd'), 'utf8'), '3'.repeat(20))
  assert.equal(await exists(path.join(seeded.caches, 'session-main-a.json')), true)
})

test('cleans selected global caches, refuses shared attachments, and keeps an explicit manual-only trash', async () => {
  const env = await makeEnv('clean-caches')
  await seedCaches(env)
  const inventory = await buildCatalogInventory('caches', env)
  const protectedAttachment = inventory.items.find((item) => item.key === 'user-attachments')
  const publicAttachment = inventory.items.find((item) => item.key === 'attachment-cache')
  const appCaches = inventory.items.find((item) => item.key === 'desktop-app-caches')

  const refused = await cleanCatalog('caches', { confirm: true, itemIds: [protectedAttachment.id] }, env)
  assert.equal(refused.ok, false)
  assert.match(refused.errors[0].reason, /protected:user-attachments/)
  assert.equal(await exists(path.join(env.dshHome, 'attachments', 'v1', 'objects', 'aa', 'original.bin')), true)

  const cleaned = await cleanCatalog('caches', { confirm: true, itemIds: [publicAttachment.id, appCaches.id] }, env)
  assert.equal(cleaned.ok, true)
  assert.equal(cleaned.quarantinedItems, 2)
  assert.equal(await exists(path.join(env.dshHome, 'cache', 'attachments')), false)
  assert.equal(await exists(path.join(env.appDataDir, 'Cache')), false)
  assert.equal(await exists(path.join(env.appDataDir, 'Code Cache')), false)
  assert.equal(await exists(path.join(env.dshHome, 'attachments')), true)
  const listed = await listCatalogTrash(env.dshHome)
  assert.equal(listed[0].category, 'caches')
  assert.equal(listed[0].items.length, 2)
  assert.equal(listed[0].expiresAt, null)
  assert.equal(listed[0].expired, false)

  const restored = await restoreCatalogBatch(env.dshHome, cleaned.batchId)
  assert.equal(restored.ok, true)
  assert.equal(await exists(path.join(env.appDataDir, 'Code Cache', 'js.bin')), true)
  assert.equal(await exists(path.join(env.dshHome, 'cache', 'attachments', 'aa', 'thumb.bin')), true)
})

test('rejects tampered trash manifests, invalid categories, and path traversal batch ids', async () => {
  const env = await makeEnv('safety')
  await seedProjects(env)
  const inventory = await buildCatalogInventory('projects', env)
  const beta = inventory.items.find((item) => item.relPath === 'beta')
  const cleaned = await cleanCatalog('projects', { confirm: true, itemIds: [beta.id] }, env)

  const manifestPath = path.join(env.dshHome, '.artifact-keeper', 'trash', cleaned.batchId, 'manifest.json')
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'))
  manifest.entries[0].originalPath = path.join(env.root, 'outside-target')
  await fs.writeFile(manifestPath, JSON.stringify(manifest))
  const restored = await restoreCatalogBatch(env.dshHome, cleaned.batchId)
  assert.equal(restored.ok, false)
  assert.equal(restored.conflicts[0].reason, 'path-validation-failed')
  assert.equal(await exists(path.join(env.root, 'outside-target')), false)
  assert.equal((await listCatalogTrash(env.dshHome)).length, 1)

  await assert.rejects(() => buildCatalogInventory('unknown', env), /unknown catalog category/)
  await assert.rejects(() => cleanCatalog('projects', { confirm: true, itemIds: [beta.id] }, { ...env, dshHome: '' }), /dshHome/)
  await assert.rejects(() => restoreCatalogBatch(env.dshHome, '../escape'), /invalid batchId/)
  await assert.rejects(() => purgeCatalogTrash(env.dshHome, { confirm: true, batchIds: ['../escape'] }), /unknown batchId/)
})
