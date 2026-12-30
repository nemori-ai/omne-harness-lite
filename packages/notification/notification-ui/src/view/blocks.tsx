import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  GlideMenu,
  IconButton,
  MoreIcon,
  PlaceBlock,
  WarningIcon,
  placeName,
  useSteadyPlaces,
} from '@omne-harness/ui-kit'
import { useState, type JSX, type ReactNode, type RefObject } from 'react'
import {
  contentsOf,
  isPressing,
  isUnseen,
  lineOf,
  waitingCount,
  type Block,
  type Contents,
} from '../model/blocks.ts'
import type { InboxDriver } from '../model/inbox-driver.ts'
import { keyOf, labelOf, type Entry, type State } from '../model/inbox-machine.ts'
import { notificationPageGroup } from '../parts.ts'
import { EntryRow, type RowDrawer } from './entry-row.tsx'
import { StandingRows, type Locate } from './standing-rows.tsx'
import type { WaitingOffer } from './use-waitings.ts'

/** How many notifications of one block are drawn before the rest is folded. */
const FOLD = 3

export type BlocksProps = Readonly<{
  blocks: readonly Block[]
  /** What is being read, once all of it arrived; null before. */
  reading: string | null
  page: RefObject<HTMLElement | null>
  titles: ReadonlyMap<string, string | null>
  openPlace: ((place: string) => void) | undefined
  offer: WaitingOffer
  state: State
  driver: InboxDriver
  focus: string | undefined
  row: RowDrawer
  locate: Locate
}>

type Shared = Pick<BlocksProps, 'state' | 'driver' | 'focus' | 'row' | 'locate'>

function Rows({
  entries,
  state,
  driver,
  focus,
  row,
  locate,
}: Shared & { entries: readonly Entry[] }): JSX.Element | null {
  if (entries.length === 0) return null
  return (
    <GlideMenu>
      <ul className="notification-list">
        {entries.map(entry => (
          <EntryRow
            key={keyOf(entry)}
            entry={entry}
            source={labelOf(state, entry.source)}
            state={state}
            driver={driver}
            focused={keyOf(entry) === focus}
            drawn={row}
            locate={locate}
          />
        ))}
      </ul>
    </GlideMenu>
  )
}

function OpenRows(props: Shared & { entries: readonly Entry[] }): JSX.Element {
  const { entries, focus } = props
  const [unfolded, setUnfolded] = useState(false)
  const folded = entries.slice(FOLD)
  const whole = unfolded || folded.some(entry => keyOf(entry) === focus)
  return (
    <>
      <Rows {...props} entries={whole ? entries : entries.slice(0, FOLD)} />
      {whole || folded.length === 0 ? null : (
        <Button
          variant="link"
          size="compact"
          className="notification-fold"
          onClick={() => setUnfolded(true)}
        >
          {folded.some(isPressing) ? (
            <WarningIcon className="notification-care" aria-label="里面有要紧的" />
          ) : null}
          另有 {folded.length} 条
        </Button>
      )}
    </>
  )
}

function Body({
  block,
  contents,
  offer,
  ...shared
}: Shared & { block: Block; contents: Contents; offer: WaitingOffer }): JSX.Element {
  const { waiting, standing, open, settled } = contents
  return (
    <>
      {waiting.map(({ from }) => (
        <div key={from.id} className="notification-waiting">
          {offer.draw(from, block.place)}
        </div>
      ))}
      <StandingRows items={standing} state={shared.state} locate={shared.locate} />
      <OpenRows {...shared} entries={open} />
      {settled.length === 0 ? null : (
        <>
          <p className="notification-settled">已了结</p>
          <Rows {...shared} entries={settled} />
        </>
      )}
    </>
  )
}

function More({ open, driver }: { open: readonly Entry[]; driver: InboxDriver }): ReactNode {
  if (open.length === 0) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label="这一块的更多动作" size="icon-compact">
          <MoreIcon aria-hidden="true" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          onSelect={() => {
            for (const entry of open) driver.mark(keyOf(entry), 'done')
          }}
        >
          这 {open.length} 条通知都办完
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const holds = (block: Block, key: string | undefined): boolean =>
  block.things.some(thing => thing.kind === 'entry' && keyOf(thing.entry) === key)

/** One block for each place; where the page was brought up on one notification, its block is open. */
export function Blocks(props: BlocksProps): JSX.Element {
  const { blocks, reading, page, titles, openPlace, offer, ...shared } = props
  const { groups, isOpen, setOpen } = useSteadyPlaces(blocks, reading, page)
  const [turnedFrom, setTurnedFrom] = useState<string>()
  const { focus } = shared
  const brought = (block: Block): boolean =>
    focus !== undefined && focus !== turnedFrom && holds(block, focus)
  return (
    <div className="notification-blocks">
      {groups.map(block => {
        const { place } = block
        const contents = contentsOf(block)
        const known = place !== null && openPlace !== undefined && titles.has(place)
        return (
          <PlaceBlock
            key={JSON.stringify(place)}
            {...notificationPageGroup.props}
            name={placeName(place, titles)}
            line={lineOf(contents)}
            fresh={contents.open.filter(isUnseen).length}
            waiting={waitingCount(contents)}
            open={isOpen(place) || brought(block)}
            onOpenChange={open => {
              if (brought(block)) setTurnedFrom(focus)
              setOpen(place, open)
            }}
            go={known ? { name: '去这段对话', go: () => openPlace(place) } : undefined}
            actions={<More open={contents.open} driver={shared.driver} />}
          >
            <Body {...shared} block={block} contents={contents} offer={offer} />
          </PlaceBlock>
        )
      })}
    </div>
  )
}
