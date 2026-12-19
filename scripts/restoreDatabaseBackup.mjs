import path from 'node:path'
import { restoreDatabaseBackup } from '../databaseBackup.mjs'

const [objectName, outputPath] = process.argv.slice(2)
if (!objectName || !outputPath) {
  throw new Error('Použití: npm run backup:restore -- <název-zálohy-v-B2> <nová-cesta-k-sqlite>')
}

const dataDirectory = path.resolve(process.env.TAXI_DATA_DIR ?? 'data')
const activeDatabasePath = path.join(dataDirectory, 'taxi.sqlite')
const absoluteOutputPath = path.resolve(outputPath)
if (absoluteOutputPath === activeDatabasePath) {
  throw new Error('Obnova nesmí zapisovat přímo do aktivní databáze; zvolte novou cestu.')
}

const result = await restoreDatabaseBackup({
  objectName,
  outputPath: absoluteOutputPath,
  serviceName: 'dispecink',
})
console.log(`Obnovená a ověřená databáze: ${result.outputPath}`)
