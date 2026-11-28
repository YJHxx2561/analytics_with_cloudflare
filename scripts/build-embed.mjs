// 把 front/dist/index.min.js 编码成 base64，写入 src/lib/embedScript.ts。
// 部署前会自动执行（predeploy），也可以手动运行：npm run build:embed
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const input = resolve(root, 'front/dist/index.min.js')
const output = resolve(root, 'src/lib/embedScript.ts')

const source = readFileSync(input)
const content =
  '// 由 scripts/build-embed.mjs 自动生成，请勿手工编辑\n' +
  '// 源脚本：front/dist/index.min.js\n' +
  'export const SCRIPT_BASE64 =\n' +
  `  '${source.toString('base64')}'\n`

writeFileSync(output, content, 'utf8')
console.log(`embed script: ${input} -> ${output} (${source.length} bytes)`)
