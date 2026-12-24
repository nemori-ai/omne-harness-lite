// Builds the code of the storage threads into one file: a thread then opens one module file, not hundreds.
// Usage: node scripts/storage-worker.mjs (after tsc wrote dist)
import { createHash } from 'node:crypto'
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { workerEntrySource, workerModules } from '@omne-harness/sqlite-provider/worker-code'

const dist = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'dist'))
const { productionStorageCatalog } = await import(join(dist, 'rows/storage/production-catalog.js'))
const { WORKER_CODE_FILE, WORKER_CODE_RECORD } = await import(
  join(dist, 'rows/storage/worker-code.js')
)
const outfile = join(dist, WORKER_CODE_FILE)
const digestOf = file => createHash('sha256').update(readFileSync(file)).digest('hex')

/** The main file of jsonc-parser is UMD, whose inner requires no bundler follows: its own ESM build of the same version stands in. */
const jsoncParser = {
  name: 'jsonc-parser',
  setup(building) {
    building.onResolve({ filter: /^jsonc-parser$/ }, ({ resolveDir }) =>
      building.resolve('jsonc-parser/lib/esm/main.js', { kind: 'import-statement', resolveDir }),
    )
  },
}

const bundled = options =>
  build({
    absWorkingDir: dist,
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'esm',
    // The files Node itself would load.
    mainFields: ['main'],
    plugins: [jsoncParser],
    metafile: true,
    logLevel: 'warning',
    ...options,
  })

/** The files whose code reached the output, not only its graph. */
const usedBy = output =>
  Object.entries(output.inputs)
    .filter(([input, { bytesInOutput }]) => input !== '<stdin>' && bytesInOutput > 0)
    .map(([input]) => resolve(dist, input))

const readsOwnAddress = new Map()
const knowsWhereItIs = file => {
  if (!readsOwnAddress.has(file))
    readsOwnAddress.set(file, readFileSync(file, 'utf8').includes('import.meta'))
  return readsOwnAddress.get(file)
}

/** A module that reaches code which reads its own address keeps its own file: built in, that code would find this file's address. */
async function withoutAddressReaders(files) {
  const names = new Map([...files].map(([digest, file]) => [file, digest]))
  const { metafile } = await bundled({
    entryPoints: [...names.keys()],
    write: false,
    outdir: join(dist, 'unwritten'),
  })
  const kept = new Map(files)
  for (const output of Object.values(metafile.outputs))
    if (output.entryPoint !== undefined && usedBy(output).some(knowsWhereItIs))
      kept.delete(names.get(resolve(dist, output.entryPoint)))
  return kept
}

const files = await withoutAddressReaders(workerModules(await productionStorageCatalog()))
const { metafile } = await bundled({
  stdin: { contents: workerEntrySource(files), resolveDir: dist, loader: 'js' },
  outfile,
  // CommonJS dependencies require Node's own modules.
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
})
const [banner, ...code] = readFileSync(outfile, 'utf8').split('\n')
if (!banner.includes('createRequire') || code.some(line => line.includes('import.meta')))
  throw new Error(`${WORKER_CODE_FILE} holds code that reads its own address`)
writeFileSync(
  join(dist, WORKER_CODE_RECORD),
  `${JSON.stringify({
    digest: digestOf(outfile),
    modules: [...files.keys()].sort(),
    inputs: Object.fromEntries(
      Object.values(metafile.outputs)
        .flatMap(usedBy)
        .map(file => [relative(dist, file).split(sep).join('/'), digestOf(file)]),
    ),
  })}\n`,
)
