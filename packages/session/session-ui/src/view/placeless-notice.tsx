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
import { startOf, type KeptItem, type KeptPlace, type PlaceMemory } from '../model/place-memory.ts'
import type { SessionDriver } from '../model/session-driver.ts'
import { leftOf, type CreateChoice, type Placeless } from '../model/session-start.ts'

const NOWHERE = '不选工作区时不限目录。'

type Props = Readonly<{
  refused: Placeless
  memory: PlaceMemory
  tenant: string | undefined
  driver: SessionDriver
}>

function placeWith(main: KeptItem, others: readonly KeptItem[]): KeptPlace {
  return { kind: 'workspaces', workspaces: [main, ...others] }
}

/** The words it was to begin with are not lost: the person need not say them again. */
function Kept({ refused }: { readonly refused: Placeless }) {
  return refused.first === null ? null : <p>你刚才说的那句还留着，建成之后一起发出去。</p>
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
  const { places, text: said } = refused
  const { left, main } = leftOf(places, refused.refused)
  const [first, ...others] = left
  const [whole, ...rest] = places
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
  const kept = <Kept refused={refused} />
  if (first === undefined) return <Nowhere refused={refused} again={again} onStart={onStart} />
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
        {kept}
        {again}
      </InlineNotice>
    )
  return (
    <InlineNotice tone="danger">
      <p>{`${said}它是主工作区，先选另一个为主。`}</p>
      {kept}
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
  refused,
  again = null,
  onStart,
}: {
  readonly refused: Placeless
  readonly again?: ReactNode
  readonly onStart: (place: KeptPlace) => void
}) {
  return (
    <InlineNotice
      tone="danger"
      action={{ label: '不选工作区建', onClick: () => onStart({ kind: 'none' }) }}
    >
      <p>{`${refused.text}${NOWHERE}`}</p>
      <Kept refused={refused} />
      {again}
    </InlineNotice>
  )
}

const ofItself = ({ definition, model }: CreateChoice): CreateChoice => ({
  ...(definition === undefined ? {} : { definition }),
  ...(model === undefined ? {} : { model }),
})

/** A session was not made because of where it was to work: which one, why, and how to make it all the same. */
export function PlacelessNotice({ refused, memory, tenant, driver }: Props) {
  const { first, choice } = refused
  const start = (place: KeptPlace): void => {
    if (tenant !== undefined) memory.use(tenant, place, null)
    driver.createSession({ ...ofItself(choice), place: startOf(place), first })
  }
  switch (refused.kind) {
    case 'one':
      return <Nowhere refused={refused} onStart={start} />
    case 'several':
      return <SomeMissing refused={refused} onStart={start} />
    case 'whole':
      return (
        <InlineNotice
          tone="danger"
          action={{
            label: '再建一次',
            onClick: () => driver.createSession({ ...ofItself(choice), place: choice, first }),
          }}
        >
          <p>{refused.text}</p>
          <Kept refused={refused} />
        </InlineNotice>
      )
  }
}
