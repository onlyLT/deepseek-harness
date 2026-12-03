/** Merge signed source roots into the existing profile without replacing unrelated settings. */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'

const [resolver, filename, seedFile, output] = process.argv.slice(2)
const { parseDocument, isSeq, isMap } = createRequire(resolver)('yaml')
const document = parseDocument(existsSync(filename) ? readFileSync(filename, 'utf8') : '[]\n')
if (document.errors.length || !isSeq(document.contents)) throw new Error('Meridian profile patch must be a YAML sequence.')
const roots = JSON.parse(readFileSync(seedFile, 'utf8')).roots
const allowed = new Set(['projects', 'responsibilities', 'policies'])
if (!Array.isArray(roots) || roots.length !== 3 || new Set(roots.map(root => root.id)).size !== 3 || roots.some(root =>
  !allowed.has(root.id) || typeof root.name !== 'string' || root.path !== `/var/lib/dsh-meridian/knowledge-libraries/${root.id}`)) {
  throw new Error('Invalid signed knowledge roots.')
}
const matches = document.contents.items.filter(item => isMap(item) && item.get('id') === 'meridian-knowledge')
if (matches.length > 1) throw new Error('Multiple knowledge overrides require manual reconciliation.')
const entry = matches[0]
if (entry) {
  const config = entry.get('config')
  if (entry.has('disabled') || (config && (!isMap(config) || config.has('dataDir') || config.has('roots')))) {
    throw new Error('Existing knowledge configuration requires manual reconciliation.')
  }
  if (!config) entry.set('config', document.createNode({}))
  entry.get('config').set('roots', document.createNode(roots))
} else document.contents.add(document.createNode({ id: 'meridian-knowledge', config: { roots } }))
writeFileSync(output, document.toString(), { mode: 0o600 })
