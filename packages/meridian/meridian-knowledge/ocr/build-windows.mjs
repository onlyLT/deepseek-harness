/** Build the optional local OCR helper with the Windows .NET Framework, without downloading dependencies. */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'win32') throw new Error('Build Windows OCR on a Windows host.')
const here = dirname(fileURLToPath(import.meta.url))
const system = process.env.SystemRoot
const framework = join(system, 'Microsoft.NET', 'Framework64', 'v4.0.30319')
const runtime = join(system, 'Microsoft.NET', 'assembly', 'GAC_MSIL', 'System.Runtime')
const assembly = readdirSync(runtime).find(name => name.startsWith('v4.0_4.0.0.0__'))
if (!assembly) throw new Error('Install .NET Framework 4.8.')
const output = join(here, '..', 'lib', 'ocr', 'WindowsOcr.exe')
mkdirSync(dirname(output), { recursive: true })
const metadata = ['Foundation', 'Graphics', 'Globalization', 'Storage', 'Media']
execFileSync(join(framework, 'csc.exe'), [
  '/nologo', '/optimize+', '/out:' + output, '/r:System.Web.Extensions.dll', '/r:System.Runtime.WindowsRuntime.dll',
  '/r:' + join(runtime, assembly, 'System.Runtime.dll'),
  ...metadata.map(name => '/r:' + join(system, 'System32', 'WinMetadata', 'Windows.' + name + '.winmd')),
  join(here, 'WindowsOcr.cs'),
], { stdio: 'inherit', windowsHide: true })
console.log(output)
