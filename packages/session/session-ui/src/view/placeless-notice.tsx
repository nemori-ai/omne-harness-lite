import {
  Button,
  InlineNotice,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@omne-harness/ui-kit'
import { useState, type ReactNode } from 'react'
import {
  nameOf,
  placeKey,
  startOf,
  type KeptItem,
  type KeptPlace,
  type PlaceMemory,
} from '../model/place-memory.ts'
import type { SessionDriver } from '../model/session-driver.ts'
import type { CreateChoice, Placeless } from '../model/session-start.ts'
import { reasonText } from '../model/workspace-selection.ts'

const NOWHERE = '不选工作区时不限目录。'

type Props = Readonly<{
  refused: Placeless
  memory: PlaceMemory
  tenant: string | undefined
  driver: SessionDriver
}>

/** What can still be started with when some of the several cannot: `main`: whether the main one is among those left. */
export function leftOf({ places, refused }: Extract<Placeless, { kind: 'several' }>): Readonly<{
  left: readonly KeptItem[]
  main: boolean
  why: string
}> {
  const why = new Map(refused.map(({ at, reason }) => [at, reason]))
  const said = places.flatMap(({ name }, at) =>
    why.has(at) ? [`「${name}」${why.get(at) ?? ''}`] : [],
  )
  return { left: places.filter((_, at) => !why.has(at)), main: !why.has(0), why: said.join('；') }
}

function placeWith(main: KeptItem, others: readonly KeptItem[]): KeptPlace {
  return { kind: 'workspaces', workspaces: [main, ...others] }
}

/** Without the main one the person says which of the others is: none of them takes its place by itself. */
function AnotherMain({
  left,
  again,
  onMade,
}: {
  readonly again: ReactNode
  readonly left: readonly KeptItem[]
  readonly onMade: (main: KeptItem) => void
}) {
  const [at, choose] = useState('')
  const main = at === '' ? undefined : left[Number(at)]
  return (
    <span className="omne-attached-ways omne-placeless-ways">
      <Select value={at} onValueChange={choose}>
        <SelectTrigger aria-label="选哪一个为主" size="sm">
          <SelectValue placeholder="选哪一个为主" />
        </SelectTrigger>
        <SelectContent>
          {left.map(({ name }, index) => (
            <SelectItem key={index} value={String(index)}>
              {name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button
        size="compact"
        variant="outline"
        disabled={main === undefined}
        onClick={() => main !== undefined && onMade(main)}
      >
        以它为主再建
      </Button>
      {again}
    </span>
  )
}

function SomeMissing({
  refused,
  onStart,
}: {
  readonly refused: Extract<Placeless, { kind: 'several' }>
  readonly onStart: (place: KeptPlace) => void
}) {
  const { left, main, why } = leftOf(refused)
  const [first, ...others] = left
  const said = `没有建成会话：${why}。`
  const [whole, ...rest] = refused.places
  const again = refused.refused.some(({ untold }) => untold) ? (
    <Button
      size="compact"
      variant="outline"
      className="omne-placeless-ways"
      onClick={() => onStart(placeWith(whole, rest))}
    >
      再试一次
    </Button>
  ) : null
  if (first === undefined) return <Nowhere said={said} again={again} onStart={onStart} />
  if (main)
    return (
      <InlineNotice
        tone="danger"
        action={{
          label: refused.refused.length === 1 ? '不带它再建' : '不带它们再建',
          onClick: () => onStart(placeWith(first, others)),
        }}
      >
        <p>{said}</p>
        {again}
      </InlineNotice>
    )
  return (
    <InlineNotice tone="danger">
      <p>{`${said}它是主工作区，先选另一个为主。`}</p>
      <AnotherMain
        left={left}
        again={again}
        onMade={chosen =>
          onStart(
            placeWith(
              chosen,
              left.filter(each => each !== chosen),
            ),
          )
        }
      />
    </InlineNotice>
  )
}

function Nowhere({
  said,
  again = null,
  onStart,
}: {
  readonly said: string
  readonly again?: ReactNode
  readonly onStart: (place: KeptPlace) => void
}) {
  return (
    <InlineNotice
      tone="danger"
      action={{ label: '不选工作区建', onClick: () => onStart({ kind: 'none' }) }}
    >
      <p>{`${said}${NOWHERE}`}</p>
      {again}
    </InlineNotice>
  )
}

/** A session was not made because of where it was to work: which one, why, and how to make it all the same. */
export function PlacelessNotice({ refused, memory, tenant, driver }: Props) {
  const start = (place: KeptPlace): void => {
    if (tenant !== undefined) memory.use(tenant, place, null)
    const { resource: _resource, places: _places, ...choice }: CreateChoice = refused.choice
    driver.createSession({ ...choice, place: startOf(place) })
  }
  if (refused.kind === 'several') return <SomeMissing refused={refused} onStart={start} />
  const last = tenant === undefined ? null : memory.read(tenant).last
  const { choice, reason } = refused
  const kept = last === null ? undefined : startOf(last).resource
  const isLast = kept !== undefined && placeKey(kept) === placeKey(choice.resource)
  const named = last !== null && isLast ? `「${nameOf(last) ?? ''}」` : ''
  return <Nowhere said={`没有建成会话：${named}${reasonText(reason)}。`} onStart={start} />
}
