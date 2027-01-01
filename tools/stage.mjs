// Orca inspects every file in a development folder, including node_modules.
// Use the same runtime files that ship from the Git tag, without build tools.
import { cp, mkdir } from 'node:fs/promises'
const root = 'test-results/plugin'
await mkdir(root, {recursive: true})
for (const item of ['orca-plugin.json', 'editor', 'shared', 'worker', 'assets', 'LICENSE', 'THIRD_PARTY.md']) {
  await cp(item, root + '/' + item, { recursive: true })
}
