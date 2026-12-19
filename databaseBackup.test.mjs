import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { openStore } from './src/store.js'
import {
  createDatabaseBackup,
  restoreDatabaseBackup,
  startDatabaseBackupScheduler,
} from './databaseBackup.mjs'

const now = new Date('2026-12-17T00:00:00.000Z')
const env = {
  BACKUP_B2_KEY_ID: 'test-key-id',
  BACKUP_B2_APPLICATION_KEY: 'test-application-key',
  BACKUP_B2_BUCKET_ID: 'test-bucket-id',
  BACKUP_B2_BUCKET_NAME: 'taxi-backups',
  BACKUP_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64url'),
  BACKUP_ENCRYPTION_KEY_ID: 'test-v1',
  BACKUP_ALERT_EMAIL: 'owner@example.test',
  BACKUP_BREVO_API_KEY: 'test-brevo-key',
  BACKUP_ALERT_FROM_EMAIL: 'backup@example.test',
}

function createTemporaryDirectory() {
  const directory = mkdtempSync(path.join(tmpdir(), 'taxi-db-backup-test-'))
  return { directory, cleanup: () => rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) }
}

function createFakeB2() {
  const files = new Map()
  const requests = []
  let failUpload = false
  const fetchImpl = async (input, options = {}) => {
    const url = String(input)
    requests.push({ url, options })
    if (url.startsWith('https://api.backblazeb2.com/')) {
      return Response.json({
        authorizationToken: 'test-token',
        apiUrl: 'https://api.backup.test',
        downloadUrl: 'https://download.backup.test',
        allowed: {
          bucketId: 'test-bucket-id',
          namePrefix: 'dispecink/',
          capabilities: ['listFiles', 'readFiles', 'writeFiles', 'deleteFiles'],
        },
      })
    }
    if (url === 'https://api.backup.test/b2api/v3/b2_get_upload_url') {
      return Response.json({
        uploadUrl: 'https://upload.backup.test/upload',
        authorizationToken: 'upload-token',
      })
    }
    if (url === 'https://api.backup.test/b2api/v3/b2_list_file_names') {
      const { prefix } = JSON.parse(options.body)
      return Response.json({
        files: [...files.values()].filter((file) => file.fileName.startsWith(prefix)),
        nextFileName: null,
      })
    }
    if (url === 'https://api.backup.test/b2api/v3/b2_delete_file_version') {
      const { fileName } = JSON.parse(options.body)
      files.delete(fileName)
      return Response.json({ fileName })
    }
    if (url === 'https://upload.backup.test/upload') {
      const chunks = []
      for await (const chunk of options.body) chunks.push(Buffer.from(chunk))
      if (failUpload) return new Response(null, { status: 503 })
      const content = Buffer.concat(chunks)
      const fileName = decodeURIComponent(options.headers['X-Bz-File-Name'])
      const file = {
        fileName,
        fileId: `file-${files.size + 1}`,
        contentLength: content.length,
        contentSha1: options.headers['X-Bz-Content-Sha1'],
        uploadTimestamp: now.getTime(),
      }
      files.set(fileName, { ...file, content })
      return Response.json(file)
    }
    if (url.startsWith('https://download.backup.test/file/')) {
      const objectName = url.slice('https://download.backup.test/file/taxi-backups/'.length)
        .split('/').map(decodeURIComponent).join('/')
      const file = files.get(objectName)
      return file ? new Response(file.content) : new Response(null, { status: 404 })
    }
    if (url === 'https://api.brevo.com/v3/smtp/email') return new Response(null, { status: 201 })
    throw new Error(`Unexpected fake request ${url}`)
  }
  return {
    files,
    requests,
    fetchImpl,
    setFailUpload(value) { failUpload = value },
  }
}

test('hourly backup snapshots a live WAL database, encrypts it, restores it, and checks its contents', async () => {
  const temp = createTemporaryDirectory()
  const sourcePath = path.join(temp.directory, 'live.sqlite')
  const outputPath = path.join(temp.directory, 'restored.sqlite')
  const liveStore = openStore(sourcePath)
  const live = new DatabaseSync(sourcePath)
  live.exec(`INSERT INTO bookings
    (id, customer, phone, pickup, destination, pickup_at, created_at, request_id, source, price_czk)
    VALUES (712, 'Test customer', '420777000111', 'A', 'B', '2026-12-18T12:00:00.000Z',
      '2026-12-17T00:00:00.000Z', 'backup-linked-ride', 'app', 450)`)
  const b2 = createFakeB2()

  try {
    const result = await createDatabaseBackup({
      sourcePath, serviceName: 'dispecink', env, fetchImpl: b2.fetchImpl, now,
      temporaryDirectory: temp.directory,
    })
    assert.match(result.fileName, /^dispecink\/2026-12-17T00-00-00-000Z-[0-9a-f-]{36}\.sqlite\.gz\.enc$/)
    assert.equal(b2.files.get(result.fileName).content.subarray(0, 8).toString(), 'TKBKP001')

    await restoreDatabaseBackup({
      objectName: result.fileName, outputPath, serviceName: 'dispecink', env,
      fetchImpl: b2.fetchImpl, temporaryDirectory: temp.directory,
    })
    const restored = openStore(outputPath)
    try {
      const booking = restored.booking(712)
      assert.equal(booking.source, 'app')
      assert.equal(booking.priceCzk, 450)
    } finally {
      restored.close()
    }
    const restoredDatabase = new DatabaseSync(outputPath, { readOnly: true })
    assert.equal(restoredDatabase.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
    assert.equal(
      restoredDatabase.prepare('SELECT request_id FROM bookings WHERE id=?').get(712).request_id,
      'backup-linked-ride',
    )
    restoredDatabase.close()
  } finally {
    live.close()
    liveStore.close()
    temp.cleanup()
  }
})

test('retention only deletes this service’s backups older than 35 days', async () => {
  const temp = createTemporaryDirectory()
  const sourcePath = path.join(temp.directory, 'source.sqlite')
  const db = new DatabaseSync(sourcePath)
  db.exec('CREATE TABLE sample (value TEXT); INSERT INTO sample VALUES (\'ok\');')
  const b2 = createFakeB2()
  const oldName = 'dispecink/old.sqlite.gz.enc'
  const recentName = 'dispecink/recent.sqlite.gz.enc'
  b2.files.set(oldName, { fileName: oldName, fileId: 'old', uploadTimestamp: now.getTime() - 36 * 86400000 })
  b2.files.set(recentName, { fileName: recentName, fileId: 'recent', uploadTimestamp: now.getTime() - 20 * 86400000 })
  b2.files.set('taxi-app/old.sqlite.gz.enc', {
    fileName: 'taxi-app/old.sqlite.gz.enc',
    fileId: 'other-service',
    uploadTimestamp: now.getTime() - 90 * 86400000,
  })

  try {
    const result = await createDatabaseBackup({
      sourcePath, serviceName: 'dispecink', env, fetchImpl: b2.fetchImpl, now,
      temporaryDirectory: temp.directory,
    })
    assert.equal(result.removedExpired, 1)
    assert.equal(b2.files.has(oldName), false)
    assert.equal(b2.files.has(recentName), true)
    assert.equal(b2.files.has('taxi-app/old.sqlite.gz.enc'), true)
  } finally {
    db.close()
    temp.cleanup()
  }
})

test('failed uploads send one owner alert and leave no success-shaped result', async () => {
  const temp = createTemporaryDirectory()
  const sourcePath = path.join(temp.directory, 'source.sqlite')
  const db = new DatabaseSync(sourcePath)
  db.exec('CREATE TABLE sample (value TEXT);')
  const b2 = createFakeB2()
  b2.setFailUpload(true)
  const messages = []
  const logger = { info() {}, warn() {}, error(message) { messages.push(message) } }

  try {
    const scheduler = startDatabaseBackupScheduler({
      sourcePath,
      serviceName: 'dispecink',
      env: { ...env, BACKUP_ENABLED: 'true' },
      fetchImpl: b2.fetchImpl,
      logger,
    })
    scheduler.stop()
    assert.equal(await scheduler.firstRun, null)
    assert.equal(await scheduler.run(), null)
    assert.equal(b2.requests.filter(({ url }) => url === 'https://api.brevo.com/v3/smtp/email').length, 1)
    assert.ok(messages.some((message) => message.includes('Zálohu se nepodařilo dokončit')))
    assert.deepEqual([...b2.files.keys()], [])
  } finally {
    db.close()
    temp.cleanup()
  }
})

test('scheduler remains off by default and rejects incomplete enabled configuration', () => {
  assert.equal(startDatabaseBackupScheduler({ env: {} }).enabled, false)
  assert.equal(startDatabaseBackupScheduler({ env: { BACKUP_ENABLED: 'false' } }).enabled, false)
  assert.throws(
    () => startDatabaseBackupScheduler({ env: { BACKUP_ENABLED: 'yes' } }),
    /musí být přesně true nebo false/,
  )
  assert.throws(
    () => startDatabaseBackupScheduler({ env: { BACKUP_ENABLED: 'true' } }),
    /Chybí proměnná prostředí/,
  )
})
