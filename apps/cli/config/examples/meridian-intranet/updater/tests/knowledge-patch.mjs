/** Exercise profile preservation and rejection through the maintenance command. */
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

const resolver = resolve(process.argv[2])
const { parseDocument } = createRequire(resolver)('yaml')
const root = mkdtempSync(join(tmpdir(), 'meridian-patch-test-'))
try {
  const input = join(root, 'input.yml'), seed = join(root, 'seed.json'), output = join(root, 'output.yml')
  const roots = ['projects', 'responsibilities', 'policies'].map(id => ({ id, name: id, path: `/var/lib/dsh-meridian/knowledge-libraries/${id}` }))
  writeFileSync(seed, JSON.stringify({ roots }))
  const run = text => {
    writeFileSync(input, text)
    return spawnSync(process.execPath, [fileURLToPath(new URL('../knowledge-patch.mjs', import.meta.url)), resolver, input, seed, output], { encoding: 'utf8' })
  }
  assert.equal(run('- id: webserver\n  config: {port: 3080}\n- id: custom\n  config:\n    value: !!js process.env.EXAMPLE\n').status, 0)
  const actual = readFileSync(output, 'utf8')
  assert.match(actual, /!!js process.env.EXAMPLE/)
  assert.equal(parseDocument(actual).getIn([0, 'config', 'port']), 3080)
  assert.equal(parseDocument(actual).getIn([2, 'config', 'roots']).items.length, 3)
  for (const text of ['{}', '- id: meridian-knowledge\n  config: {roots: []}', '- id: meridian-knowledge\n  config: {dataDir: /custom}', '- id: meridian-knowledge\n  disabled: true']) {
    assert.notEqual(run(text).status, 0)
  }
  assert.equal(run('- id: meridian-knowledge\n  config: {maxDocuments: 25000}').status, 0)
  assert.equal(parseDocument(readFileSync(output, 'utf8')).getIn([0, 'config', 'maxDocuments']), 25000)
  console.log('Knowledge profile merge preserves unrelated YAML and rejects conflicting settings.')
} finally { rmSync(root, { recursive: true, force: true }) }
