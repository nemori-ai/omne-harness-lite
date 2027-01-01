import type {
  AccountAccess,
  Checked,
  FindAnswer,
  HistoryAnswer,
  ImProvider,
  PeopleAnswer,
  Pulled,
  SendAnswer,
} from '@omne-harness/im-contract'
import { z } from 'zod'

const id = z.string().min(1).max(500)
const NAME = 200
const TEXT = 20_000
const CUT = '…[cut here]'
/** What people wrote there is as long as they made it: it is cut, never a reason to hear nothing. */
const cutAt = (max: number, mark = '') =>
  z
    .string()
    .nullish()
    .transform(said =>
      said == null ? '' : said.length > max ? `${said.slice(0, max)}${mark}` : said,
    )
const named = cutAt(NAME)
const text = cutAt(TEXT, CUT)
const reason = z.string().min(1).max(200)
const at = z.iso.datetime({ offset: true }).transform(said => new Date(said).toISOString())
const place = z.object({ id, name: named, kind: z.enum(['group', 'private']) })
const speaker = z.object({
  id,
  name: named,
  kind: z.enum(['colleague', 'bot', 'outsider', 'unknown']),
})
const heardSchema = z.object({
  id,
  kind: z.enum(['said', 'edited', 'withdrawn']).default('said'),
  of: id.nullable().default(null),
  place,
  topic: id.nullable().default(null),
  quotes: id.nullable().default(null),
  from: speaker,
  addressed: z.enum(['yes', 'no', 'unsaid']),
  text,
  files: z
    .array(z.object({ name: named, type: named }))
    .max(50)
    .default([]),
  at,
})
const cursor = z.string().min(1).max(4_000)
const PAGE = 200
const answers = {
  pull: z.object({ heard: z.array(z.unknown()), cursor }),
  check: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('ready'),
      self: z.object({ id, name: named }).transform(self => ({ ...self, bot: null, team: null })),
    }),
    z.object({
      kind: z.literal('fault'),
      faults: z
        .array(
          z.object({
            kind: z.enum(['key-missing', 'key-refused', 'permission-missing', 'unreachable']),
            what: z.string().max(NAME).nullable().default(null),
          }),
        )
        .min(1)
        .max(8),
    }),
  ]),
  send: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('sent'), id, place: id, topic: id.nullable().default(null) }),
    z.object({ kind: z.literal('refused'), reason, gone: z.boolean().default(false) }),
    z.object({ kind: z.literal('too-soon'), afterMs: z.number().int().min(1).max(86_400_000) }),
    z.object({ kind: z.literal('unknown'), reason }),
  ]),
  find: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('found'), id, place: id, topic: id.nullable().default(null) }),
    z.object({ kind: z.enum(['not-there', 'cannot']) }),
  ]),
  history: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('read'),
      messages: z.array(z.object({ id, from: speaker, text, at })).max(PAGE),
      more: id.nullable().default(null),
    }),
    z.object({ kind: z.literal('unavailable'), reason }),
  ]),
  people: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('read'),
      people: z
        .array(
          z.object({
            id,
            name: named,
            title: z.string().nullable().default(null),
            outside: z.boolean(),
          }),
        )
        .transform(people => people.slice(0, PAGE)),
      groups: z
        .array(z.object({ id, name: named, outside: z.boolean() }))
        .transform(groups =>
          groups.slice(0, PAGE).map(group => ({ ...group, kind: 'group' as const })),
        ),
    }),
    z.object({ kind: z.literal('unavailable'), reason }),
  ]),
} as const
type Asked = keyof typeof answers

const aboutSchema = z.strictObject({
  hearsUnaddressed: z.boolean(),
  topics: z.boolean(),
  history: z.boolean(),
  startsTalks: z.boolean(),
  buttons: z.boolean().optional(),
  speaksAs: z.enum(['assistant', 'person']),
  maxChars: z.number().int().min(1).max(100_000),
  carriesId: z.boolean(),
})
const formSchema = z.strictObject({
  title: z.string().min(1).max(60),
  steps: z
    .array(
      z.strictObject({
        says: z.string().min(1).max(400),
        link: z.url().max(2_000).nullable().default(null),
      }),
    )
    .max(12)
    .default([]),
})

const problemIn = (what: string, { issues }: z.ZodError): string => {
  const [issue] = issues
  return `${what}${issue === undefined || issue.path.length === 0 ? '' : `.${issue.path.join('.')}`}: ${issue?.message ?? 'not of the declared shape'}`
}
function declared<T>(what: string, schema: z.ZodType<T>, value: unknown): T {
  const read = schema.safeParse(value)
  if (read.success) return read.data
  throw new TypeError(problemIn(what, read.error))
}

/** Why the code of a tenant gives none of these: an agent may have written it, and what it says must never count as the person's own act. */
const NOT_A_TENANTS: Readonly<Record<string, string>> = {
  connect:
    'a platform a tenant brings is asked with pull, every ten seconds at most, and holds no connection of its own: give pull instead',
  card: 'a platform a tenant brings shows no cards: nobody can be bound on it, so what is pressed there could not be known to be the person',
  recard: 'a platform a tenant brings shows no cards, so there is none to change',
}
const NEEDED = ['check', 'pull', 'send', 'people'] as const
const OPTIONAL = ['find', 'history'] as const

const UNREACHABLE: Checked = { kind: 'fault', faults: [{ kind: 'unreachable', what: null }] }
const UNKNOWN: SendAnswer = { kind: 'unknown', reason: 'no answer that could be read' }
const UNAVAILABLE = { kind: 'unavailable', reason: 'no answer that could be read' } as const

/** What the code of a tenant gave, as a platform: every answer of it is read before it is believed. `as`: whom the ports it is lent act for. `tells`: where its author reads what was wrong. */
export function guestProvider(
  made: unknown,
  as: unknown,
  tells: (wrong: string) => void = () => {},
): ImProvider {
  if (typeof made !== 'object' || made === null || Array.isArray(made))
    throw new TypeError(
      'the code gives one platform: { about, form, check, pull, send, people, … }',
    )
  const given = made as Readonly<Record<string, unknown>>
  for (const [name, why] of Object.entries(NOT_A_TENANTS))
    if (given[name] !== undefined) throw new TypeError(`${name}: ${why}`)
  const about = { ...declared('about', aboutSchema, given['about']), buttons: false }
  const form = declared('form', formSchema, given['form'])
  const known = ['about', 'form', ...NEEDED, ...OPTIONAL]
  const other = Object.keys(given).find(name => !known.includes(name))
  if (other !== undefined) throw new TypeError(`${other}: a platform has no such part`)
  for (const name of NEEDED)
    if (typeof given[name] !== 'function') throw new TypeError(`${name}: a function is needed`)
  if (about.history !== (given['history'] !== undefined))
    throw new TypeError('history: it is there exactly where about.history is true')

  async function asks<T>(what: Asked, schema: z.ZodType<T>, input: object): Promise<T> {
    const answer = await (given[what] as (input: unknown) => unknown)({ ...input, principal: as })
    const read = schema.safeParse(answer)
    if (read.success) return read.data
    const wrong = problemIn(`what ${what} answered`, read.error)
    tells(wrong)
    throw new TypeError(wrong)
  }
  // Keys are never handed to it: they go in server.outbound.credentials, and the host puts them in.
  const open = <T extends AccountAccess>({ keys: _keys, signal: _signal, ...rest }: T) => rest
  const { find, history } = given
  return {
    about,
    form: { ...form, keys: [] },
    check: (on): Promise<Checked> =>
      asks('check', answers.check, open(on)).catch(() => UNREACHABLE),
    pull: async (from): Promise<Pulled> => {
      const page = await asks('pull', answers.pull, open(from))
      // One that cannot be read is left out and told of: kept, it would hold up all that is said after it, for good.
      const heard = page.heard.flatMap((each, at) => {
        const read = heardSchema.safeParse(each)
        if (read.success) return [read.data]
        tells(problemIn(`what pull answered, heard.${String(at)} is left out`, read.error))
        return []
      })
      return { heard, cursor: page.cursor }
    },
    send: (input): Promise<SendAnswer> =>
      asks('send', answers.send, open(input)).catch(() => UNKNOWN),
    // One that fails has not said whether the message is there, and is not taken to have: it throws, and is asked again.
    find: async (input): Promise<FindAnswer> =>
      find === undefined ? { kind: 'cannot' } : asks('find', answers.find, open(input)),
    people: (input): Promise<PeopleAnswer> =>
      asks('people', answers.people, open(input)).catch(() => UNAVAILABLE),
    ...(history === undefined
      ? {}
      : {
          history: (input): Promise<HistoryAnswer> =>
            asks('history', answers.history, open(input)).catch(() => UNAVAILABLE),
        }),
  }
}
