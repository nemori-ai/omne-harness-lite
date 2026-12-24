// 数据里全部金标准的步，在这棵树的产品上照不照收（不起部署、不调模型）。缺的 intent 由跑题脚本补，这里只数。
// 用法：node bench/run/gold-check.mjs <数据仓库的 official-tools-use 目录>
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { judged } from './deploy.mjs'

const files = readdirSync(process.argv[2], { recursive: true }).filter(name =>
  name.endsWith('.jsonl.gz'),
)
const steps = files.flatMap(name =>
  gunzipSync(readFileSync(join(process.argv[2], name)))
    .toString('utf8')
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line))
    .flatMap(row =>
      (row.gold?.paths ?? []).flatMap(path =>
        (path.steps ?? []).map(step => ({ row: row.id, ...step })),
      ),
    ),
)
const { mended, refused } = judged(steps)
for (const each of refused.slice(0, 20))
  console.log(`refused ${steps[each.id].row}: ${each.reason}`)
console.log(`${steps.length} gold steps: ${mended} need an intent, ${refused.length} refused`)
process.exit(steps.length === 0 || refused.length > 0 ? 1 : 0)
