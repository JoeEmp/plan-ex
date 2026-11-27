/** Assemble client.js from lib/core.js and src/client.part.js. */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
const core = readFileSync(join(root, 'lib/core.js'), 'utf8')
  .replace(/^export\s+/gm, '')
  .replace(/export\s*\{[^}]*\}\s*$/m, '')
  .trimEnd()
const source = readFileSync(join(root, 'src/client.part.js'), 'utf8')
const marker = '    /*__CORE__*/'
if (!source.includes(marker)) throw new Error('client.part.js is missing the CORE marker')
const indented = core.split('\n').map(line => line === '' ? '' : `    ${line}`).join('\n')
writeFileSync(join(root, 'client.js'), source.replace(marker, indented))
console.log('client.js written')
