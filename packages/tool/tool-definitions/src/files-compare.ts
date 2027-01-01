import type { ContentReference } from '@omne-harness/content-block'
import {
  judgeFileComparison,
  type CallFailure,
  type FileComparers,
  type FileComparison,
} from '@omne-harness/tool-contract/provider'
import type { FilesAuthorEnvironment } from './environment.ts'
import { fileFailure, namedPath, type FileAsk } from './files-failures.ts'
import { referenceFailure } from './media-failures.ts'
import type { Failed } from './program-side.ts'

export type Origin = Readonly<{
  /** A path, or `none`: the file is new. */
  base: string | undefined
  reference: ContentReference | undefined
  meant: readonly string[]
}>
/** What is said of the comparison in the receipt, and in the one line a person sees. */
export type Told = Readonly<{ text: readonly string[]; brief?: string }>

/** Places named in one receipt. */
const PLACES_TOLD = 20
const closed = (why: string, instead: string): Failed => ({
  failure: { kind: 'closed', why, instead },
})
const places = (count: number) => `${String(count)} place${count === 1 ? '' : 's'}`
function listed(all: readonly string[], more = ''): string {
  const rest = all.length - PLACES_TOLD
  return `${all.slice(0, PLACES_TOLD).join('; ')}${rest > 0 ? `; and ${String(rest)} more${more}` : ''}`
}

export const isNew = ({ base }: Origin): boolean => base === 'none'
const isGiven = ({ base, reference }: Origin) => base !== undefined || reference !== undefined

/** A file of a kind nobody compares here goes out as ever; a base that was given is told to be of no use. */
export const uncompared = (origin: Origin, extension: string): Told =>
  isGiven(origin) && !isNew(origin)
    ? { text: [`Not compared with its base: no comparison for .${extension} files here.`] }
    : { text: [] }

const unread = (why: string, origin: Origin): Told => ({
  text: [
    `Not compared with ${isGiven(origin) && !isNew(origin) ? 'its base' : 'any base'}: ${why}. Nobody checked what else changed.`,
  ],
  brief: '没有比成',
})

type WholeBase = Uint8Array | 'too-large' | Failed
async function baseBytes(
  { base, reference }: Origin,
  ask: FileAsk,
  media: FilesAuthorEnvironment['media'],
  maxBytes: number,
): Promise<WholeBase | undefined> {
  if (reference !== undefined) {
    if (Number(reference.bytes) > maxBytes) return 'too-large'
    const original = await media.read({ ref: reference })
    return 'failure' in original
      ? { failure: referenceFailure(original.failure) }
      : original.ok.bytes
  }
  if (base === undefined || base === 'none') return undefined
  return wholeFile({ ...ask, path: base }, maxBytes)
}

/** All of a file, in one state of it. */
export async function wholeFile(ask: FileAsk, maxBytes: number, asOf?: string): Promise<WholeBase> {
  const { files, path } = ask
  const stat = await files.stat({ path })
  if (stat.kind !== 'done') return { failure: await fileFailure(stat, ask) }
  const { sizeBytes, version } = stat.value
  const changed: CallFailure = {
    kind: 'busy',
    why: `${namedPath(path, ask.directory)} changed while it was read`,
    again: 'now',
  }
  if (asOf !== undefined && version !== asOf) return { failure: changed }
  if (sizeBytes > maxBytes) return 'too-large'
  const whole = new Uint8Array(sizeBytes)
  for (let offsetBytes = 0; offsetBytes < sizeBytes;) {
    const read = await files.read({ path, offsetBytes, limitBytes: sizeBytes - offsetBytes })
    if (read.kind !== 'done') return { failure: await fileFailure(read, ask) }
    const { bytes } = read.value
    if (read.value.version !== version || bytes.byteLength === 0) return { failure: changed }
    if (offsetBytes + bytes.byteLength > sizeBytes) return { failure: changed }
    whole.set(bytes, offsetBytes)
    offsetBytes += bytes.byteLength
  }
  return whole
}

type Lent = Exclude<ReturnType<FileComparers['borrow']>, string>
export type Comparing = Readonly<{
  ask: FileAsk
  said: string
  origin: Origin
  media: FilesAuthorEnvironment['media']
  signal: AbortSignal
  now(): number
}>

/** Whether the bytes of a file may be handed over, and what is told of them. */
export async function comparedWithBase(
  now: Uint8Array,
  lent: Lent,
  { ask, said, origin, media, signal, now: clock }: Comparing,
): Promise<Told | Failed> {
  const base = await baseBytes(origin, ask, media, lent.maxBytes)
  if (base === 'too-large')
    return unread(
      `the base is larger than the ${String(lent.maxBytes)} bytes that are compared`,
      origin,
    )
  if (base !== undefined && !(base instanceof Uint8Array)) return base
  const answer = await lent
    .compare({
      now,
      ...(base === undefined ? {} : { base }),
      isNew: isNew(origin),
      meant: origin.meant,
      at: clock(),
      signal,
    })
    .then(judgeFileComparison, () => undefined)
  if (answer === undefined) return unread('the comparison broke', origin)
  return toldOf(answer, said, origin, lent.meant)
}

const ALSO_MEANT =
  'put them back as they were; or, where one was to change, add it to meant exactly as it is written here and send the call again'

function toldOf(
  answer: FileComparison,
  said: string,
  origin: Origin,
  written: string,
): Told | Failed {
  const unused =
    origin.meant.length > 0 && !isGiven(origin)
      ? ['meant was of no use: no base was given to compare with.']
      : []
  switch (answer.kind) {
    case 'within':
      return within(answer, written)
    case 'beyond':
      return beyond(answer, said)
    case 'same':
      return origin.meant.length > 0
        ? closed(
            `${said} says what its base says, and meant names ${places(origin.meant.length)} that were to change`,
            'make the change and save it, or give as base the file as it was before',
          )
        : { text: ['Compared with its base: nothing is another.'], brief: '和底本一样' }
    case 'broken':
      return closed(
        `${said} cannot be opened: ${listed(answer.faults)}`,
        'make the file again from its base and change only what was asked',
      )
    case 'needs-base':
      return closed(
        `${said} was made from another file (${answer.because}), and the call does not say from which`,
        `name that file in base and what was to change in meant (${written}); for a file that is new all the same, give base "none"`,
      )
    case 'new':
      return {
        text: [
          `Not compared: it is new${answer.created === undefined ? '' : `, by its own record made ${answer.created}`}.`,
          ...unused,
        ],
        brief: '新做的，没有比',
      }
    case 'not-compared':
      return unread(answer.why, origin)
  }
}

type Found = Extract<FileComparison, { kind: 'within' }>
function within({ changed, followed, notices, unknown }: Found, written: string): Told {
  const along = followed.length === 0 ? '' : `，跟着变 ${String(followed.length)} 处`
  return {
    text: [
      `Compared with its base: changed ${places(changed.length)} as meant${changed.length === 0 ? '' : ` (${listed(changed)})`}; nothing else.`,
      ...(followed.length === 0 ? [] : [`Changed along with them: ${listed(followed)}.`]),
      ...(notices.length === 0 ? [] : [`To look at: ${listed(notices)}.`]),
      ...(unknown.length === 0
        ? []
        : [
            `In meant, but in neither file: ${listed(unknown.map(each => JSON.stringify(each)))}. Places are written so: ${written}.`,
          ]),
    ],
    brief: `改了 ${String(changed.length)} 处${along}，别的没动`,
  }
}

function beyond(answer: Extract<FileComparison, { kind: 'beyond' }>, said: string): Failed {
  const named = answer.beyond.map(({ at, says }) => `${JSON.stringify(at)} (${says})`)
  const wrong = answer.beyond.filter(({ mayBeMeant }) => !mayBeMeant).length
  const only =
    wrong === 0
      ? ''
      : wrong === answer.beyond.length
        ? 'put them right: none of these goes through by naming it in meant'
        : `${ALSO_MEANT}. ${places(wrong)} of them cannot be meant and must be put right`
  return closed(
    `${said} is another than its base in ${places(answer.beyond.length)} that meant does not name: ${listed(named, ', which a wider place in meant, such as a whole sheet, section or slide, may cover')}`,
    only === '' ? ALSO_MEANT : only,
  )
}
