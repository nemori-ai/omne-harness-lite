import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  originRef,
  type FileDigest,
  type FileRequest,
  type FileSetAside,
} from '@omne-harness/execution-environment-contract'
import {
  createHostFilesEngine,
  hostObjectToken,
  type HostFilesEngineOptions,
} from '../../src/host-files.ts'

export const text = (value: string) => new TextEncoder().encode(value)
export const digestOf = (value: string): FileDigest =>
  `sha256:${createHash('sha256').update(value).digest('hex')}`

const tenant = (() => {
  const parsed = tenantCodec.parse(
    JSON.stringify({
      organization: 'org_0123456789abcdefghjkmnpqrs',
      account: 'acc_0123456789abcdefghjkmnpqrs',
    }),
  )
  if (!parsed.ok) throw new Error('tenant fixture did not parse')
  return parsed.value
})()

export const common = {
  requestId: 'r',
  access: { principal: 'subject-a', tenant },
  origin: originRef('call-1'),
  binding: { kind: 'host_machine' as const },
}

export const at = async (path: string, objectAt = path): Promise<FileRequest<string>> => ({
  ...common,
  path,
  named: await hostObjectToken(objectAt),
})

export type Bench = Readonly<{ base: string; dir: string; state: string }>

/** A volume to run the same cases on, and how names are put in place there: `volumes.spec.ts` sets both. */
const volume = process.env['OMNE_SWAP_VOLUME']

export async function bench(within = volume ?? tmpdir()): Promise<Bench> {
  const base = await realpath(await mkdtemp(join(within, 'omne-swap-')))
  const [dir, state] = [join(base, 'work'), join(base, 'state')]
  await mkdir(dir)
  await mkdir(state)
  return { base, dir, state }
}

export const clear = ({ base }: Bench) => rm(base, { recursive: true, force: true })

export function filesOf(
  { dir, state }: Bench,
  options: Omit<HostFilesEngineOptions, 'scope'> & {
    rooted?: boolean
    limits?: Parameters<typeof createHostFilesEngine>[1]
  } = {},
) {
  const { rooted = false, limits, ...rest } = options
  const scope = rooted ? { read: dir, write: dir } : {}
  return createHostFilesEngine({ scope, stateDirectory: state, ...rest }, limits).facilityFor('a')
}

export type Files = ReturnType<typeof filesOf>

export const sideNamesIn = async (dir: string) =>
  (await readdir(dir)).filter(name => name.startsWith('.omne-'))

export const replaceOn = async (files: Files, path: string, was: string, to: string) =>
  files.write({
    ...(await at(path)),
    mode: 'replace',
    bytes: text(to),
    expected: { digest: digestOf(was) },
  })

export const removeOn = async (files: Files, path: string, was: string) =>
  files.remove({ ...(await at(path)), recursive: false, expected: { digest: digestOf(was) } })

export async function keptText(
  files: Files,
  answer: unknown,
  as: 'kept' | 'leftover' = 'kept',
): Promise<string | undefined> {
  const kept = (answer as { value?: FileSetAside }).value?.[as]
  if (kept === undefined) return undefined
  const read = await files.readKept({ ...common, kept })
  if (read.kind !== 'done') throw new Error(`the kept file reads as ${read.kind}`)
  return new TextDecoder().decode(read.value.bytes)
}

/** Whether files are changed here through directories held open. */
export const holdsDirectories = process.platform !== 'win32'

/** How a changed name is put in place here, and what is done last before what is there is checked. */
export const by =
  process.platform === 'darwin' && process.env['OMNE_SWAP_BY'] !== 'link' ? 'exchange' : 'link'
export const beforeCheck = by === 'exchange' ? 'staged' : 'linked'

/** Such a user may read and write any file, whatever its permissions say. */
export const mayAnything = process.getuid?.() === 0
