import type { AttachedHere, HeldHere, LinePlace, PlaceHere } from './attached-here.ts'
import { placeActions, READ_ONLY_LIMIT, type PlaceAct } from './place-actions.ts'
import type { PickHow } from './place-change.ts'
import type { Unwritable } from './workspace-selection.ts'
import type {
  AttachedPlace,
  AttachedThrough,
  PathOf,
  SessionResource,
} from './session-resources.ts'

/** `why`: why it cannot be done now; then it stays in the menu and says so. `note`: what is to be known before it is done. */
export type ChipAction = Readonly<{
  label: string
  run: () => void
  why?: string | null
  note?: string
}>
/** `asks`: a press opens the menu however little is in it, for what is not to be done by a slip. `goes`: it is on its way there. `aside`: said after its words, fainter. */
export type Chip = Readonly<{
  key: string
  words: string
  hint: string
  icon?: 'drb' | 'read-only'
  aside?: string
  asks?: true
  goes?: true
  actions?: readonly ChipAction[]
}>

const NOT_CHOSEN = '不选工作区'
const NOT_CHOSEN_HINT = '不选时 agent 的文件工具不限在哪个目录，比选了一个能碰到的还多'
const EMPTIED = '没有工作区'
export const EMPTIED_WORDS = `读写都不许；要不限目录，选「${NOT_CHOSEN}」`
export const GOING = '正在换过去'
const LET_GO = '放开，允许改'
const READ_ONLY = { icon: 'read-only', aside: '只读' } as const

type Drawn = Pick<AttachedPlace, 'name' | 'writable' | 'standing'>

const whereOf = ({ standing }: Drawn): string | null =>
  standing.kind === 'usable' ? standing.directory : (standing.path ?? null)

function placeWords(place: Drawn, places: readonly Drawn[]): string {
  const { name } = place
  const twin = places.some(other => other !== place && other.name === name)
  return twin ? (whereOf(place) ?? name) : name
}

function placeChip(key: string, place: Drawn, places: readonly Drawn[]): Chip {
  const { standing } = place
  const words = placeWords(place, places)
  if (standing.kind !== 'usable')
    return {
      key,
      words: `${words} · ${standing.kind === 'unread' ? '暂时读不出' : '用不了'}`,
      hint: `${standing.reason}。${whereOf(place) ?? '说不出它在哪个目录'}`,
    }
  const hint = standing.directory
  return place.writable
    ? { key, words, hint }
    : { key, words, hint: `只读，不许改：${hint}。${READ_ONLY_LIMIT}`, ...READ_ONLY }
}

const missingOf = (silent: readonly string[]): string => silent.map(each => `「${each}」`).join('')

function drbWords({ title, unusable, silent }: Omit<AttachedThrough, 'drb'>) {
  const name = title ?? '这份 DRB'
  if (unusable !== null) return { words: `${name} · 用不了`, hint: unusable }
  if (silent.length === 0) return { words: name, hint: '这份 DRB 带来下面这几个工作区' }
  const missing = missingOf(silent)
  return { words: `${name} · 少了${missing}`, hint: `${missing}没有答出来，暂时读不出` }
}

export const keyIn = ({ workspace, instance, subdirectory }: AttachedPlace): string =>
  JSON.stringify([workspace, instance, subdirectory])

export function chipsOf(resource: SessionResource): readonly Chip[] {
  switch (resource.kind) {
    case 'unread':
    case 'unreadable':
      return []
    case 'none':
      return [{ key: 'none', words: NOT_CHOSEN, hint: NOT_CHOSEN_HINT }]
    case 'emptied':
      return [{ key: 'emptied', words: EMPTIED, hint: EMPTIED_WORDS }]
    case 'attached': {
      const { through, places } = resource
      const each = places.map(place => placeChip(keyIn(place), place, places))
      const isKnown = through?.title != null || through?.unusable != null
      if (through === null || (!isKnown && through.silent.length === 0)) return each
      return [{ key: through.drb, icon: 'drb', ...drbWords(through) }, ...each]
    }
  }
}

function heldChip(
  { mark, name, directories, why, instead }: HeldHere,
  letGo: ChipAction | null,
): Chip {
  const where = directories.length === 0 ? '现在说不出它管着哪个目录' : directories.join('、')
  const said = [why, instead].filter(each => each !== null)
  return {
    key: mark,
    words: `${name} · 已拿掉，仍不许改`,
    hint: [`它不在挂着的几个里了，但这个会话还是不许改它里面的文件：${where}`, ...said].join('。'),
    icon: 'read-only',
    ...(letGo === null ? {} : { asks: true, actions: [letGo] }),
  }
}

const NAMED_MARKS = 3

/** Why nothing can be written, wherever the session works, and what to do about it. */
export function unwritableWords(why: Unwritable, held: readonly HeldHere[]): string {
  if (why.why === 'untold')
    return `现在哪里都写不了：「${why.name}」不许改，却一直说不出它在哪个目录。放开它才写得进去`
  const over = why.kept - why.most
  const some = held.filter(({ attached }) => !attached).slice(0, Math.min(over, NAMED_MARKS))
  const named = some.map(({ name }) => `「${name}」`).join('')
  return `现在哪里都写不了：拿掉了仍不许改的有 ${String(why.kept)} 处，最多 ${String(why.most)} 处。再放开 ${String(over)} 处才写得进去${named === '' ? '' : `，例如${named}`}`
}

/** What can be done from the line; null while it can only be looked at. */
export type Doing = Readonly<{
  open: (how: PickHow) => void
  act: (act: Exclude<PlaceAct, 'replace' | 'open-drb'>, place: PlaceHere) => void
  letGo: (held: HeldHere) => void
}>
export type Opening = ((drb: string) => void) | undefined

function actionsOn(
  here: AttachedHere,
  place: PlaceHere,
  doing: Doing,
  openDrb: Opening,
): readonly ChipAction[] {
  return placeActions(here, place).flatMap(({ act, ...said }): readonly ChipAction[] => {
    if (act === 'replace') return [{ ...said, run: () => doing.open('replace') }]
    if (act !== 'open-drb') return [{ ...said, run: () => doing.act(act, place) }]
    const drb = place.brought?.drb ?? here.drb?.drb
    return drb === undefined || openDrb === undefined ? [] : [{ ...said, run: () => openDrb(drb) }]
  })
}

/** The chips of what is attached, each with what a person can do on it, then what is not attached any more and still is not to be changed. */
export function chipsHere(
  here: AttachedHere,
  resource: SessionResource,
  doing: Doing | null,
  openDrb: Opening,
  pathOf: PathOf,
): readonly Chip[] {
  const { drb, places, held } = here
  const through = resource.kind === 'attached' ? resource.through : null
  const silent = through?.silent ?? []
  const title: readonly Chip[] =
    drb?.named === true
      ? [
          {
            key: drb.drb,
            icon: 'drb',
            ...drbWords({ title: drb.title, unusable: null, silent }),
            ...(doing === null
              ? {}
              : {
                  actions: [
                    { label: '换成别的…', run: () => doing.open('replace') },
                    ...(openDrb === undefined
                      ? []
                      : [{ label: '打开这份 DRB', run: () => openDrb(drb.drb) }]),
                  ],
                }),
          },
        ]
      : silent.length === 0
        ? []
        : [{ key: 'silent', words: `少了${missingOf(silent)}`, hint: '没有答出来，暂时读不出' }]
  const drawn = places.map(({ at, standing, ...place }) => ({
    ...place,
    standing:
      standing.kind === 'usable' || at === null ? standing : { ...standing, path: pathOf(at) },
  }))
  const each = places.map((place, index) => ({
    ...placeChip(place.key, drawn[index]!, drawn),
    ...(doing === null ? {} : { actions: actionsOn(here, place, doing, openDrb) }),
  }))
  const kept = held
    .filter(({ attached }) => !attached)
    .map(mark =>
      heldChip(mark, doing === null ? null : { label: LET_GO, run: () => doing.letGo(mark) }),
    )
  return [...title, ...each, ...kept]
}

export const goingChip = ({ key, name, readonly, coming }: LinePlace): Chip => ({
  key,
  words: name,
  hint: coming === true ? GOING : name,
  ...(readonly ? READ_ONLY : {}),
  ...(coming === true ? { goes: true } : {}),
})
