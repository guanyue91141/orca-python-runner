import { readFile, writeFile } from 'node:fs/promises'
import { Resvg } from '@resvg/resvg-js'

// Generate on a Windows machine with Segoe UI and Consolas installed.
const cover = new Resvg(await readFile('tools/cover.svg', 'utf8'))
await writeFile('assets/cover.png', cover.render().asPng())
