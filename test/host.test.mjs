import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs/promises'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { apply } from '../index.js'

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SANDBOX = path.join(PLUGIN_ROOT, '.test-tmp', 'host')
let envBackup

before(async () => {
  envBackup = { DSH_HOME: process.env.DSH_HOME, DSH_PROFILE_DIR: process.env.DSH_PROFILE_DIR }
  await fs.mkdir(SANDBOX, { recursive: true })
})

after(async () => {
  if (envBackup.DSH_HOME === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = envBackup.DSH_HOME
  if (envBackup.DSH_PROFILE_DIR === undefined) delete process.env.DSH_PROFILE_DIR
  else process.env.DSH_PROFILE_DIR = envBackup.DSH_PROFILE_DIR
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

async function makeHost() {
  const root = path.join(SANDBOX, `case-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`)
  const workspace = path.join(root, 'workspace')
  const dshHome = path.join(root, 'home')
  const appDataDir = path.join(root, 'appdata', 'userdata')
  await fs.mkdir(workspace, { recursive: true })
  await fs.mkdir(dshHome, { recursive: true })
  await fs.mkdir(appDataDir, { recursive: true })
  await put(workspace, 'demo/README.md', '# Demo Project\n\nA small demo project used for the host route test.\n')
  await put(workspace, '.tmp/old.txt', 'scratch')
  const sessionLog = await put(dshHome, 'sessions/ws1/session-live-1/session.v4.jsonl.zstd', 'log')
  const projection = {
    version: 7,
    record: {
      identity: { formatVersion: 4, createdAt: 1000, cwd: workspace, isSeeded: false, inheritedEventCount: 0 },
      rows: {
        title: { ver: 1, seq: 1, val: 'Live Demo Chat' },
        titleInput: { ver: 3, seq: 1, val: { first: { seq: 1, text: 'Remember the live demo' }, count: 1, lastSeq: 1 } },
        turnOutline: { ver: 2, seq: 1, val: { turns: [{ prompt: 'Remember the live demo', response: 'ok' }] } },
        sessionListMetadata: { ver: 1, seq: 1, val: { blank: false, lastPromptAt: 2000 } },
        subagent: { ver: 2, seq: 1, val: {} },
        subagentCatalog: { ver: 6, seq: 1, val: { inheritedEventCount: 0, head: { values: [] } } },
      },
    },
  }
  const projectionPath = await put(dshHome, 'storages/session_projcache/sessions/session-live-1.json', JSON.stringify(projection))
  await put(dshHome, 'cache/attachments/thumb.bin', 'thumb-data')
  await put(dshHome, 'attachments/v1/objects/aa/original.bin', 'original-data')
  await put(appDataDir, 'Cache/entry.bin', 'cache-data')

  process.env.DSH_HOME = dshHome
  process.env.DSH_PROFILE_DIR = path.join(dshHome, 'profiles', 'desktop')
  const tools = []
  const commands = []
  const routes = []
  const disposers = []
  const liveAgents = [{ id: 'session-live-1', session: { id: 'session-live-1' } }]
  const liveSessions = [{ id: 'session-live-1' }]
  const ctx = {
    get(name) {
      if (name === 'agents') return { list: () => liveAgents }
      if (name === 'sessions') return { list: () => liveSessions, get: () => undefined }
      if (name === 'workingDirectory') return { defaultDirectory: workspace, get: () => workspace }
      if (name === 'workspaceRegistry') return { list: () => [{ path: workspace, title: 'demo-workspace' }], archivedSessionIds: ['session-live-1'] }
      return undefined
    },
    tools: { register(definition) { tools.push(definition); return () => {} } },
    commands: { register(definition) { commands.push(definition); return () => {} } },
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose); return () => {} },
    inject(names, callback) {
      if (names.includes('webServer')) {
        callback({
          effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose); return () => {} },
          webServer: { register(route) { routes.push(route); return () => {} } },
        })
      }
    },
    logger: { info() {}, warn() {} },
  }
  await apply(ctx, {})
  assert.equal(routes.length, 1)
  assert.equal(tools.length, 1)
  assert.equal(commands.length, 1)
  async function request(method, routePath, body) {
    const route = routes[0]
    const req = new EventEmitter()
    req.method = method
    req.url = route.path + routePath
    return await new Promise((resolve, reject) => {
      const res = {
        statusCode: 0,
        headers: undefined,
        writeHead(status, headers) { this.statusCode = status; this.headers = headers },
        end(text) {
          try {
            resolve({ status: this.statusCode, body: JSON.parse(String(text || '{}')) })
          } catch (error) {
            reject(error)
          }
        },
      }
      route.handler(req, res).catch(reject)
      if (body !== undefined) req.emit('data', Buffer.from(JSON.stringify(body)))
      req.emit('end')
    })
  }
  return {
    root, workspace, dshHome, appDataDir, tools, commands, routes, disposers, request,
    paths: { sessionLog, projectionPath, cacheFile: path.join(dshHome, 'cache', 'attachments', 'thumb.bin'), attachment: path.join(dshHome, 'attachments', 'v1', 'objects', 'aa', 'original.bin') },
    cleanup() { for (const dispose of disposers.reverse()) { try { dispose() } catch {} } },
  }
}

test('host routes inventory, protect live sessions, clean/restore/purge projects, and protect shared attachments', async () => {
  const host = await makeHost()
  try {
    const workspaces = await host.request('GET', '/workspaces')
    assert.equal(workspaces.status, 200)
    assert.equal(workspaces.body.current, await fs.realpath(host.workspace))

    const projects = await host.request('POST', '/catalog/inventory', { category: 'projects', workspace: host.workspace })
    assert.equal(projects.status, 200)
    const demo = projects.body.items.find((item) => item.relPath === 'demo')
    assert.equal(demo.title, 'Demo Project')
    assert.match(demo.description, /small demo project/)

    const sessions = await host.request('POST', '/catalog/inventory', { category: 'sessions', workspace: host.workspace, session_id: 'session-live-1' })
    const live = sessions.body.items.find((item) => item.sessionId === 'session-live-1')
    assert.equal(live.title, 'Live Demo Chat')
    assert.deepEqual(live.protectedReasons, ['live-session'])
    assert.equal(live.archived, true)

    const refusedSession = await host.request('POST', '/catalog/clean', {
      category: 'sessions', item_ids: [live.id], session_id: 'session-live-1', confirm: true,
    })
    assert.equal(refusedSession.body.ok, false)
    assert.equal(await exists(host.paths.sessionLog), true)

    const caches = await host.request('POST', '/catalog/inventory', { category: 'caches' })
    const attachments = caches.body.items.find((item) => item.key === 'user-attachments')
    assert.equal(attachments.protectedReasons.includes('user-attachments'), true)
    const refusedAttachment = await host.request('POST', '/catalog/clean', {
      category: 'caches', item_ids: [attachments.id], confirm: true,
    })
    assert.equal(refusedAttachment.body.ok, false)
    assert.equal(await exists(host.paths.attachment), true)

    const cleaned = await host.request('POST', '/catalog/clean', {
      category: 'projects', workspace: host.workspace, item_ids: [demo.id], confirm: true,
    })
    assert.equal(cleaned.status, 200)
    assert.equal(cleaned.body.ok, true)
    assert.equal(await exists(path.join(host.workspace, 'demo')), false)

    const catalogTrash = await host.request('GET', '/catalog/trash')
    assert.equal(catalogTrash.body.trash.length, 1)
    assert.equal(catalogTrash.body.trash[0].category, 'projects')
    assert.equal(catalogTrash.body.trash[0].store, 'catalog')

    const restored = await host.request('POST', '/catalog/restore', { batch_id: cleaned.body.batchId })
    assert.equal(restored.body.ok, true)
    assert.equal(await exists(path.join(host.workspace, 'demo', 'README.md')), true)

    const cleanedAgain = await host.request('POST', '/catalog/clean', {
      category: 'projects', workspace: host.workspace, item_ids: [demo.id], confirm: true,
    })
    assert.equal(cleanedAgain.body.ok, true)
    const purged = await host.request('POST', '/catalog/purge', { batch_id: cleanedAgain.body.batchId, confirm: true })
    assert.equal(purged.body.ok, true)
    assert.equal(purged.body.removedBatches, 1)
    assert.ok(purged.body.reclaimedBytes > 0)
    assert.equal((await host.request('GET', '/catalog/trash')).body.trash.length, 0)

    const missingConfirm = await host.request('POST', '/catalog/clean', {
      category: 'projects', workspace: host.workspace, item_ids: [demo.id],
    })
    assert.equal(missingConfirm.status, 400)

    const tool = host.tools[0]
    const toolResult = await tool.execute({ action: 'scan', max_items: 5 }, {
      agent: { id: 'session-live-1', session: { id: 'session-live-1' } },
    })
    assert.equal(toolResult.ok, true)
    assert.equal(toolResult.workspace, await fs.realpath(host.workspace))
    assert.ok(Array.isArray(toolResult.items))
  } finally {
    host.cleanup()
  }
})
