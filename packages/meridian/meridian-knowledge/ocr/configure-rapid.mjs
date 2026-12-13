/** Register an installed CPU-only RapidOCR Python environment after checking both model loading and inference. */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const python = process.argv[2]
if (!python || !isAbsolute(python)) throw new Error('Pass the absolute path of the Python executable with rapidocr-onnxruntime 1.x.')
const here = dirname(fileURLToPath(import.meta.url))
const blank = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const result = execFileSync(python, ['-I', '-u', join(here, 'paddle_worker.py'), '--rapid', '16000000', '40000'],
  { input: blank + '\n', timeout: 60_000, windowsHide: true, encoding: 'utf8' })
const [ready, record] = result.trim().split(/\r?\n/u)
if (ready !== 'ready' || !record || record === 'failed' || !Array.isArray(JSON.parse(record).blocks)) {
  throw new Error('RapidOCR did not return a valid response. Check the offline environment and model files.')
}
const target = join(here, '..', 'lib', 'ocr')
mkdirSync(target, { recursive: true })
writeFileSync(join(target, 'rapid-python.txt'), python + '\n', 'utf8')
console.log('Registered local RapidOCR.')
