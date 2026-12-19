import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto'
import { DatabaseSync, backup as sqliteBackup } from 'node:sqlite'
import { constants } from 'node:fs'
import { appendFile, copyFile, mkdir, mkdtemp, open, rm, stat, writeFile } from 'node:fs/promises'
import { createReadStream, createWriteStream } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGunzip, createGzip } from 'node:zlib'

const FORMAT_MAGIC = Buffer.from('TKBKP001')
const BACKUP_INTERVAL_MS = 60 * 60 * 1000
const RETENTION_DAYS = 35
const BACKUP_API_ROOT = 'https://api.backblazeb2.com/b2api/v3'

function required(env, key) {
  const value = env[key]?.trim()
  if (!value) throw new Error(`Chybí proměnná prostředí ${key}.`)
  return value
}

function decodeEncryptionKey(value) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(value)) {
    throw new Error('BACKUP_ENCRYPTION_KEY musí být base64url zakódovaný 32bajtový klíč.')
  }
  const key = Buffer.from(value, 'base64url')
  if (key.length !== 32) throw new Error('BACKUP_ENCRYPTION_KEY musí být base64url klíč o 32 bajtech.')
  return key
}

function backupConfig(env, { requireAlert = false } = {}) {
  const encryptionKeyId = required(env, 'BACKUP_ENCRYPTION_KEY_ID')
  if (!/^[A-Za-z0-9._-]{1,32}$/.test(encryptionKeyId)) {
    throw new Error('BACKUP_ENCRYPTION_KEY_ID smí obsahovat 1–32 bezpečných znaků.')
  }
  const alertEmail = env.BACKUP_ALERT_EMAIL?.trim() ?? ''
  const brevoApiKey = env.BACKUP_BREVO_API_KEY?.trim() || env.BREVO_API_KEY?.trim() || ''
  const alertFromEmail = env.BACKUP_ALERT_FROM_EMAIL?.trim() || env.RECEIPT_FROM_EMAIL?.trim() || ''
  if (requireAlert && (!alertEmail || !brevoApiKey || !alertFromEmail)) {
    throw new Error('Pro upozornění na chybu zálohy nastavte BACKUP_ALERT_EMAIL, Brevo API key a adresu odesílatele.')
  }
  if (alertEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(alertEmail)) {
    throw new Error('BACKUP_ALERT_EMAIL musí být platná e-mailová adresa.')
  }
  return {
    keyId: required(env, 'BACKUP_B2_KEY_ID'),
    applicationKey: required(env, 'BACKUP_B2_APPLICATION_KEY'),
    bucketId: required(env, 'BACKUP_B2_BUCKET_ID'),
    bucketName: required(env, 'BACKUP_B2_BUCKET_NAME'),
    encryptionKey: decodeEncryptionKey(required(env, 'BACKUP_ENCRYPTION_KEY')),
    encryptionKeyId,
    alertEmail,
    brevoApiKey,
    alertFromEmail,
  }
}

function assertSuccessful(response, operation) {
  if (!response.ok) throw new Error(`${operation} selhalo (HTTP ${response.status}).`)
}

async function postJson(fetchImpl, url, token, body, operation) {
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: {
      Authorization: token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  assertSuccessful(response, operation)
  return response.json()
}

async function authorizeB2(config, fetchImpl, serviceName) {
  const credentials = Buffer.from(`${config.keyId}:${config.applicationKey}`).toString('base64')
  const response = await fetchImpl(`${BACKUP_API_ROOT}/b2_authorize_account`, {
    headers: { Authorization: `Basic ${credentials}` },
  })
  assertSuccessful(response, 'Autorizace úložiště záloh')
  const result = await response.json()
  const storageApi = result.apiInfo?.storageApi
  const apiUrl = result.apiUrl ?? storageApi?.apiUrl
  const downloadUrl = result.downloadUrl ?? storageApi?.downloadUrl
  if (!result.authorizationToken || !apiUrl || !downloadUrl
    || result.allowed?.bucketId !== config.bucketId
    || result.allowed?.namePrefix !== `${serviceName}/`) {
    throw new Error('Úložiště musí používat klíč omezený na bucket a prefix této služby.')
  }
  const requiredCapabilities = ['listFiles', 'readFiles', 'writeFiles', 'deleteFiles']
  if (!requiredCapabilities.every((capability) => result.allowed.capabilities?.includes(capability))) {
    throw new Error('Klíč úložiště nemá potřebná omezená oprávnění pro zálohu a obnovu.')
  }
  return { token: result.authorizationToken, apiUrl, downloadUrl }
}

async function calculateSha1(filename) {
  const hash = createHash('sha1')
  for await (const chunk of createReadStream(filename)) hash.update(chunk)
  return hash.digest('hex')
}

async function checkDatabase(filename) {
  const db = new DatabaseSync(filename, { readOnly: true })
  try {
    const result = db.prepare('PRAGMA integrity_check').all()
    if (result.length !== 1 || result[0].integrity_check !== 'ok') {
      throw new Error('SQLite integrity_check nevrátil ok.')
    }
    if (db.prepare('PRAGMA foreign_key_check').all().length) {
      throw new Error('SQLite foreign_key_check našel osiřelé záznamy.')
    }
  } finally {
    db.close()
  }
}

async function createSnapshot(sourcePath, snapshotPath) {
  await stat(sourcePath)
  const source = new DatabaseSync(sourcePath, { readOnly: true })
  try {
    await checkDatabase(sourcePath)
    await sqliteBackup(source, snapshotPath)
  } finally {
    source.close()
  }
  await checkDatabase(snapshotPath)
}

async function encryptSnapshot(snapshotPath, encryptedPath, encryptionKey, keyId) {
  const iv = randomBytes(12)
  const keyIdBytes = Buffer.from(keyId, 'ascii')
  const header = Buffer.concat([FORMAT_MAGIC, Buffer.from([keyIdBytes.length]), keyIdBytes, iv])
  const cipher = createCipheriv('aes-256-gcm', encryptionKey, iv)
  cipher.setAAD(header)
  await writeFile(encryptedPath, header, { flag: 'wx' })
  await pipeline(createReadStream(snapshotPath), createGzip(), cipher, createWriteStream(encryptedPath, { flags: 'a' }))
  await appendFile(encryptedPath, cipher.getAuthTag())
}

async function decryptSnapshot(encryptedPath, snapshotPath, encryptionKey, expectedKeyId) {
  const handle = await open(encryptedPath, 'r')
  let header
  let tag
  try {
    const size = (await handle.stat()).size
    const initial = Buffer.alloc(FORMAT_MAGIC.length + 1)
    await handle.read(initial, 0, initial.length, 0)
    if (!initial.subarray(0, FORMAT_MAGIC.length).equals(FORMAT_MAGIC)) {
      throw new Error('Soubor nemá podporovaný formát zálohy.')
    }
    const keyIdLength = initial[FORMAT_MAGIC.length]
    if (!keyIdLength || keyIdLength > 32) throw new Error('Záloha má neplatnou hlavičku.')
    const headerLength = initial.length + keyIdLength + 12
    if (size <= headerLength + 16) throw new Error('Záloha je neúplná.')
    header = Buffer.alloc(headerLength)
    initial.copy(header)
    await handle.read(header, initial.length, headerLength - initial.length, initial.length)
    tag = Buffer.alloc(16)
    await handle.read(tag, 0, tag.length, size - tag.length)
  } finally {
    await handle.close()
  }

  const keyIdStart = FORMAT_MAGIC.length + 1
  const keyIdLength = header[FORMAT_MAGIC.length]
  const keyId = header.subarray(keyIdStart, keyIdStart + keyIdLength).toString('ascii')
  if (keyId !== expectedKeyId) throw new Error(`Záloha vyžaduje šifrovací klíč ${keyId}.`)
  const iv = header.subarray(keyIdStart + keyIdLength)
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey, iv)
  decipher.setAAD(header)
  decipher.setAuthTag(tag)
  const size = (await stat(encryptedPath)).size
  try {
    await pipeline(
      createReadStream(encryptedPath, { start: header.length, end: size - tag.length - 1 }),
      decipher,
      createGunzip(),
      createWriteStream(snapshotPath, { flags: 'wx' }),
    )
  } catch {
    await rm(snapshotPath, { force: true })
    throw new Error('Záloha je poškozená nebo její autentizace selhala.')
  }
  await checkDatabase(snapshotPath)
}

async function listFiles(session, config, fetchImpl) {
  const files = []
  let startFileName
  do {
    const page = await postJson(
      fetchImpl,
      `${session.apiUrl}/b2api/v3/b2_list_file_names`,
      session.token,
      {
        bucketId: config.bucketId,
        prefix: `${session.serviceName}/`,
        maxFileCount: 10000,
        ...(startFileName ? { startFileName } : {}),
      },
      'Seznam záloh v úložišti',
    )
    files.push(...(page.files ?? []))
    const nextFileName = page.nextFileName ?? null
    if (nextFileName && nextFileName === startFileName) throw new Error('Stránkování seznamu záloh se neposunulo.')
    startFileName = nextFileName
  } while (startFileName)
  return files
}

async function removeExpiredFiles(session, config, fetchImpl, now) {
  const cutoff = now - RETENTION_DAYS * 24 * 60 * 60 * 1000
  const oldFiles = (await listFiles(session, config, fetchImpl))
    .filter((file) => file.fileName.startsWith(`${session.serviceName}/`)
      && Number(file.uploadTimestamp) < cutoff)
  for (const file of oldFiles) {
    await postJson(
      fetchImpl,
      `${session.apiUrl}/b2api/v3/b2_delete_file_version`,
      session.token,
      { fileName: file.fileName, fileId: file.fileId },
      'Mazání zálohy starší než retenční lhůta',
    )
  }
  return oldFiles.length
}

async function uploadEncryptedFile(session, config, fetchImpl, filename, objectName, snapshotAt) {
  const upload = await postJson(
    fetchImpl,
    `${session.apiUrl}/b2api/v3/b2_get_upload_url`,
    session.token,
    { bucketId: config.bucketId },
    'Získání cíle pro zálohu',
  )
  const fileStat = await stat(filename)
  const sha1 = await calculateSha1(filename)
  const response = await fetchImpl(upload.uploadUrl, {
    method: 'POST',
    headers: {
      Authorization: upload.authorizationToken,
      'X-Bz-File-Name': encodeURIComponent(objectName),
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(fileStat.size),
      'X-Bz-Content-Sha1': sha1,
      'X-Bz-Info-snapshot-at': encodeURIComponent(snapshotAt),
      'X-Bz-Info-format': 'TKBKP001',
    },
    body: createReadStream(filename),
    duplex: 'half',
  })
  assertSuccessful(response, 'Nahrání zašifrované zálohy')
  const result = await response.json()
  if (!result.fileId || result.fileName !== objectName || result.contentSha1 !== sha1
    || Number(result.contentLength) !== fileStat.size) {
    throw new Error('Úložiště nepotvrdilo integritu nahrané zálohy.')
  }
  return { fileId: result.fileId, size: fileStat.size, sha1 }
}

async function sendFailureAlert(config, fetchImpl, serviceName, error) {
  const response = await fetchImpl('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': config.brevoApiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      sender: { email: config.alertFromEmail },
      to: [{ email: config.alertEmail }],
      subject: `Taxi Koblížek: záloha ${serviceName} selhala`,
      textContent: `Automatická záloha služby ${serviceName} selhala. Čas: ${new Date().toISOString()}. Chyba: ${error.message}`,
    }),
  })
  assertSuccessful(response, 'Odeslání upozornění na neúspěšnou zálohu')
}

export async function createDatabaseBackup({
  sourcePath,
  serviceName,
  env = process.env,
  fetchImpl = fetch,
  now = new Date(),
  temporaryDirectory = tmpdir(),
} = {}) {
  const config = backupConfig(env)
  if (!/^[a-z0-9-]+$/.test(serviceName ?? '')) throw new Error('Název služby pro zálohu je neplatný.')
  const absoluteSourcePath = path.resolve(sourcePath ?? '')
  const directory = await mkdtemp(path.join(temporaryDirectory, 'taxi-backup-'))
  const snapshotPath = path.join(directory, 'snapshot.sqlite')
  const encryptedPath = path.join(directory, 'snapshot.sqlite.gz.enc')
  try {
    const session = { ...(await authorizeB2(config, fetchImpl, serviceName)), serviceName }
    await createSnapshot(absoluteSourcePath, snapshotPath)
    await encryptSnapshot(snapshotPath, encryptedPath, config.encryptionKey, config.encryptionKeyId)
    const backupDate = now instanceof Date ? now : new Date(now)
    const timestamp = backupDate.toISOString().replace(/[:.]/g, '-')
    const objectName = `${serviceName}/${timestamp}-${randomUUID()}.sqlite.gz.enc`
    const uploaded = await uploadEncryptedFile(
      session, config, fetchImpl, encryptedPath, objectName, backupDate.toISOString(),
    )
    const removed = await removeExpiredFiles(session, config, fetchImpl, backupDate.getTime())
    return { fileName: objectName, fileId: uploaded.fileId, size: uploaded.size, removedExpired: removed }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

export async function restoreDatabaseBackup({
  objectName,
  outputPath,
  serviceName,
  env = process.env,
  fetchImpl = fetch,
  temporaryDirectory = tmpdir(),
} = {}) {
  const config = backupConfig(env)
  if (!/^[a-z0-9-]+$/.test(serviceName ?? '')
    || typeof objectName !== 'string'
    || !new RegExp(`^${serviceName}/\\d{4}-\\d{2}-\\d{2}T\\d{2}-\\d{2}-\\d{2}-\\d{3}Z-[0-9a-f-]{36}\\.sqlite\\.gz\\.enc$`).test(objectName)) {
    throw new Error('Záloha nepatří nakonfigurované službě.')
  }
  const absoluteOutputPath = path.resolve(outputPath ?? '')
  await mkdir(path.dirname(absoluteOutputPath), { recursive: true })
  try {
    await stat(absoluteOutputPath)
    throw new Error('Výstupní databáze již existuje; obnova ji nikdy nepřepisuje.')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }

  const directory = await mkdtemp(path.join(temporaryDirectory, 'taxi-restore-'))
  const encryptedPath = path.join(directory, 'download.sqlite.gz.enc')
  const snapshotPath = path.join(directory, 'restored.sqlite')
  try {
    const session = await authorizeB2(config, fetchImpl, serviceName)
    const encodedName = objectName.split('/').map(encodeURIComponent).join('/')
    const url = new URL(`/file/${encodeURIComponent(config.bucketName)}/${encodedName}`, session.downloadUrl)
    const response = await fetchImpl(url, { headers: { Authorization: session.token } })
    assertSuccessful(response, 'Stažení zálohy z úložiště')
    if (!response.body) throw new Error('Úložiště vrátilo prázdnou zálohu.')
    await pipeline(
      Readable.fromWeb(response.body),
      createWriteStream(encryptedPath, { flags: 'wx' }),
    )
    await decryptSnapshot(encryptedPath, snapshotPath, config.encryptionKey, config.encryptionKeyId)
    await copyFile(snapshotPath, absoluteOutputPath, constants.COPYFILE_EXCL)
    return { outputPath: absoluteOutputPath }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

export function startDatabaseBackupScheduler({
  sourcePath,
  serviceName,
  env = process.env,
  fetchImpl = fetch,
  logger = console,
} = {}) {
  if (env.BACKUP_ENABLED === undefined || env.BACKUP_ENABLED === 'false') {
    return { enabled: false, stop() {} }
  }
  if (env.BACKUP_ENABLED !== 'true') throw new Error('BACKUP_ENABLED musí být přesně true nebo false.')
  const config = backupConfig(env, { requireAlert: true })
  let running = false
  let failureAlertSent = false
  const run = async () => {
    if (running) {
      logger.warn(`[backup:${serviceName}] Předchozí záloha stále běží; tento interval se přeskočil.`)
      return
    }
    running = true
    try {
      const result = await createDatabaseBackup({ sourcePath, serviceName, env, fetchImpl })
      logger.info(`[backup:${serviceName}] Záloha ověřena a nahrána: ${result.fileName}`)
      failureAlertSent = false
      return result
    } catch (error) {
      logger.error(`[backup:${serviceName}] Zálohu se nepodařilo dokončit: ${error.message}`)
      if (!failureAlertSent) {
        try {
          await sendFailureAlert(config, fetchImpl, serviceName, error)
          failureAlertSent = true
        } catch (alertError) {
          logger.error(`[backup:${serviceName}] Upozornění majiteli se nepodařilo odeslat: ${alertError.message}`)
        }
      }
      return null
    } finally {
      running = false
    }
  }
  const firstRun = run()
  let timer
  const alignmentTimer = setTimeout(() => {
    void run()
    timer = setInterval(() => { void run() }, BACKUP_INTERVAL_MS)
    timer.unref()
  }, BACKUP_INTERVAL_MS - (Date.now() % BACKUP_INTERVAL_MS))
  alignmentTimer.unref()
  return {
    enabled: true,
    run,
    firstRun,
    stop: () => {
      if (timer) clearInterval(timer)
      clearTimeout(alignmentTimer)
    },
  }
}

export const BACKUP_RETENTION_DAYS_FOR_DOCUMENTATION = RETENTION_DAYS
