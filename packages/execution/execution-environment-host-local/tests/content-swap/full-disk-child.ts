/** Runs in a mount namespace of its own, where the directory it is given has become a file system of one megabyte. */
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { at, bench, digestOf, filesOf } from './changing.ts'

const [, , mountPoint = ''] = process.argv
execFileSync('mount', ['-t', 'tmpfs', '-o', 'size=1m', 'tmpfs', mountPoint])
const b = await bench(mountPoint)
const path = `${b.dir}/note.md`
const before = 'b'.repeat(300_000)
writeFileSync(path, before)
const files = filesOf(b)
const bytes = new Uint8Array(900_000)
const write = { mode: 'replace' as const, bytes }
const plain = await files.write({ ...(await at(path)), ...write })
const checked = await files.write({
  ...(await at(path)),
  ...write,
  expected: { digest: digestOf(before) },
})
const small = await files.write({
  ...(await at(path)),
  ...write,
  bytes: bytes.subarray(0, 100),
  expected: { digest: digestOf(before) },
})
process.stdout.write(
  JSON.stringify({
    plain,
    checked,
    isWhole: small.kind === 'done',
    after: readFileSync(path).byteLength,
    names: readdirSync(b.dir),
  }),
)
