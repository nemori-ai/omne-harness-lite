// Builds the code of the storage threads into one file: a thread then opens one module file, not hundreds.
// Usage: node scripts/storage-worker.mjs (after tsc wrote dist)
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { workerEntrySource, workerModules } from '@omne-harness/sqlite-provider/worker-code'
import { built, bundled, digestOf, dist, recorded } from './bundling.mjs'

const { productionStorageCatalog } = await built('rows/storage/production-catalog.js')
const { WORKER_CODE_FILE, WORKER_CODE_RECORD } = await built('rows/storage/worker-code.js')
const outfile = join(dist, WORKER_CODE_FILE)
const modules = workerModules(await productionStorageCatalog())
const files = await bundled(dist, {
  stdin: { contents: workerEntrySource(modules), resolveDir: dist, loader: 'js' },
  outfile,
})
writeFileSync(
  join(dist, WORKER_CODE_RECORD),
  `${JSON.stringify({
    digest: digestOf(outfile),
    modules: [...modules.keys()].sort(),
    inputs: recorded(files),
  })}\n`,
)
