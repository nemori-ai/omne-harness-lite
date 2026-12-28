import { digestBytes } from '@omne-harness/assets'
import { fail } from '@omne-harness/operation-result'
import { given } from '@omne-harness/tool-contract/provider'
import type { Handler, Ready } from './commands.ts'
import type { HeldSetting, HeldSettings, SettingWritten } from './port.ts'
import {
  changed,
  closed,
  columns,
  denied,
  done,
  silent,
  unsettled,
  wrong,
  type Answer,
} from './results.ts'
import { noCategory, notHeld } from './text.ts'

type Ordinary = Extract<HeldSetting, { kind: 'ordinary' }>
type Change = Parameters<HeldSettings['write']>[0]['change']

const VALUE_SHOWN_MAX = 200
const SOURCE: Readonly<Record<NonNullable<Ordinary['source']>, string>> = {
  tenant: 'set here',
  organization: 'from the organization',
  default: 'default',
}
const CONFIGURED = { yes: 'set', no: 'not set', unknown: 'not known whether set' } as const
const NOT_WRITABLE = {
  'by-person': 'it is for a person to set, on the settings page',
  experiment: 'it is an experiment, which a person sets on the settings page',
  locked: 'locked by the organization',
  'prohibited-above': 'prohibited by the organization',
  'not-a-source': 'this layer does not set it',
  'out-of-bound': 'the value is outside what the organization allows',
} as const
const BY_A_PERSON =
  'configure writes or clears an ordinary setting. A secret or a permission is set by a person, on the settings page or on a card.'
const GIVE_ONE = 'give value to write the setting, or clear: true to clear what this layer set'

const json = (value: unknown) => JSON.stringify(value) ?? 'null'

function shown(value: unknown): string {
  const points = [...json(value)]
  return points.length <= VALUE_SHOWN_MAX
    ? points.join('')
    : `${points.slice(0, VALUE_SHOWN_MAX).join('')}...`
}

function typeOf(schema: unknown): string {
  const read = (key: string): unknown =>
    typeof schema === 'object' && schema !== null ? Reflect.get(schema, key) : undefined
  const choices = read('enum')
  if (Array.isArray(choices)) return choices.map(json).join('|')
  const type = read('type')
  return typeof type === 'string' ? type : 'json'
}

const notWritable = (
  setting: Ordinary,
  why: Exclude<keyof typeof NOT_WRITABLE, 'out-of-bound'>,
): Answer =>
  fail({
    kind: 'denied',
    why: `${setting.item} cannot be written here: ${NOT_WRITABLE[why]}`,
    change: null,
  })

function rowOf(setting: HeldSetting): readonly string[] {
  if (setting.kind === 'secret') return [setting.item, 'secret', CONFIGURED[setting.configured]]
  if (setting.kind === 'permission') return [setting.item, 'permission', 'not read here']
  const { effective, source, writable } = setting
  return [
    setting.item,
    effective.kind === 'set' ? shown(effective.value) : 'unset',
    source === null ? '' : SOURCE[source],
    typeOf(setting.schema),
    writable === 'yes' ? '' : `cannot be written here: ${NOT_WRITABLE[writable]}`,
  ]
}

/** The settings of one held asset or independent declaration as the tenant layer has them now, or why they cannot be read. */
const INDEPENDENT_CATEGORY = 'independent'

function unknownCategory(faces: Ready['faces'], category: string): Answer | null {
  if (category === INDEPENDENT_CATEGORY) return null
  return faces.categories.describe(category) === undefined
    ? noCategory(faces.categories, category)
    : null
}

const notThere = ({ category, name }: Readonly<{ category: string; name: string }>): Answer =>
  category === INDEPENDENT_CATEGORY
    ? wrong(
        'name',
        name,
        'no independent settings are declared under it; it is written as <provider>/<definition>',
      )
    : notHeld(category, name)

async function held(
  { source, faces }: Ready,
  asset: Readonly<{ category: string; name: string }>,
): Promise<Readonly<{ face: HeldSettings; items: readonly HeldSetting[] }> | Answer> {
  const missingCategory = unknownCategory(faces, asset.category)
  if (missingCategory !== null) return missingCategory
  let face: HeldSettings | undefined
  let read: Awaited<ReturnType<HeldSettings['list']>> = 'unavailable'
  try {
    face = source.settings()
    if (face !== undefined) read = await face.list(asset)
  } catch {
    read = 'unavailable'
  }
  if (face === undefined || read === 'unavailable') return silent()
  if (read === 'denied') return denied()
  if (read === 'not-held') return notThere(asset)
  return { face, items: read }
}

export const settings: Handler<'settings'> = async (ready, { category, name }) => {
  const read = await held(ready, { category, name })
  if (!('items' in read)) return read
  const body =
    read.items.length === 0
      ? ['It has no setting.']
      : [...columns(read.items.map(rowOf)), BY_A_PERSON]
  return done(`settings ${category} ${name}`, body, ready.source.revision())
}

// AS-28: only an ordinary item is written; a secret or a permission is refused before any write.
function writableOf(
  asset: Readonly<{ category: string; name: string }>,
  items: readonly HeldSetting[],
  item: string,
): Ordinary | Answer {
  const found = items.find(one => one.item === item)
  if (found === undefined) {
    const ordinary = items.filter(one => one.kind === 'ordinary').map(one => one.item)
    const listed = ordinary.length === 0 ? 'it has none' : `it takes one of ${ordinary.join(', ')}`
    return wrong('item', item, `${asset.category} ${asset.name} has no such setting; ${listed}`)
  }
  if (found.kind === 'secret')
    return closed(
      `${item} is a secret, and its value is not written through this tool`,
      'ask the person to set it on the settings page',
    )
  if (found.kind === 'permission')
    return closed(
      `${item} is a permission, and it is not read or written through this tool`,
      'the person decides it on a card or on the settings page',
    )
  return found.writable === 'yes' ? found : notWritable(found, found.writable)
}

const already = (setting: Ordinary, change: Change): boolean =>
  change.kind === 'clear'
    ? setting.own.kind === 'unset'
    : setting.own.kind === 'set' && json(setting.own.value) === json(change.value)

function refused(
  asset: Readonly<{ category: string; name: string }>,
  setting: Ordinary,
  value: unknown,
  outcome: Exclude<SettingWritten, 'written' | 'no-change'>,
): Answer {
  switch (outcome) {
    case 'denied':
      return denied()
    case 'gone':
      return notThere(asset)
    case 'invalid':
      return wrong(
        'value',
        value,
        `it does not fit ${setting.item}, whose schema is ${given(setting.schema)}`,
      )
    case 'conflict':
      return changed(
        `${setting.item} changed while this was being written; a new try takes a new id`,
        'settings',
      )
    case 'unavailable':
      return silent()
    case 'unknown':
      return unsettled('configure')
    case 'out-of-bound':
      return wrong('value', value, `it is outside what the organization allows for ${setting.item}`)
    default:
      return notWritable(setting, outcome)
  }
}

export const configure: Handler<'configure'> = async (ready, params) => {
  const { id, category, name, item, value, clear } = params
  if ((value === undefined) === (clear !== true)) return wrong('the arguments', undefined, GIVE_ONE)
  const change: Change = clear === true ? { kind: 'clear' } : { kind: 'set', value }
  const asset = { category, name }
  const read = await held(ready, asset)
  if (!('items' in read)) return read
  const setting = writableOf(asset, read.items, item)
  if (!('kind' in setting)) return setting
  const said = change.kind === 'clear' ? { cleared: true } : { value }
  const receipt = (changed: boolean) => json({ id, category, name, item, ...said, changed })
  const revision = () => ready.source.revision()
  if (already(setting, change))
    return done('configure', [receipt(false), 'this layer already has it so.'], revision())
  const facts = json([id, category, name, item, change, setting.revision])
  const operation = `configure/${digestBytes(new TextEncoder().encode(facts))}`
  let outcome: SettingWritten
  try {
    outcome = await read.face.write({ asset, item, operation, revision: setting.revision, change })
  } catch {
    outcome = 'unknown'
  }
  if (outcome === 'written')
    return done('configure', [receipt(true), 'written. settings shows the value now.'], revision())
  if (outcome === 'no-change')
    return done('configure', [receipt(false), 'this layer already has it so.'], revision())
  return refused(asset, setting, value, outcome)
}
