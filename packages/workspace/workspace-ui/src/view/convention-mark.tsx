import {
  Button,
  CloseIcon,
  DropdownMenuItem,
  IconButton,
  InlineNotice,
  LoadingIndicator,
  type InlineNoticeProps,
} from '@omne-harness/ui-kit'
import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from 'react'
import { titleOf, troubleWords, type Trouble } from '../model/convention-words.ts'
import type {
  ConventionHere,
  DirectoryConventions,
  Press,
  Proposal,
  Wanted,
} from '../model/directory-conventions.ts'
import type { FileRoot } from '../model/file-tree.ts'

const CODE = 'code'

export type ConventionDoing = Readonly<{
  conventions: DirectoryConventions
  /** Opens a directory as its convention has it. */
  open: (root: FileRoot, here: ConventionHere) => void
}>

/** Null where directories are only files. */
export const ConventionContext = createContext<ConventionDoing | null>(null)

const nowhere = () => () => undefined
const never = () => 0

type Place = Readonly<{ root: FileRoot; path: string }>

/** What is known of one directory here, and what can be done about it; null where there is nothing. */
export function useConvention(place: Place | null) {
  const doing = useContext(ConventionContext)
  const { told, turnedDown } = doing?.conventions ?? {}
  useSyncExternalStore(told?.subscribe ?? nowhere, told?.count ?? never)
  useSyncExternalStore(turnedDown?.told.subscribe ?? nowhere, turnedDown?.told.count ?? never)
  if (doing === null || place === null) return null
  const { conventions, open } = doing
  const { root, path } = place
  const { at } = root
  const read = conventions.of(at)
  const here = read.directories.get(path) ?? null
  const press = conventions.pressAt(at, path)
  const proposed = root.writable ? (read.proposed.get(path) ?? []) : []
  const isPut = (each: Proposal): boolean =>
    conventions.turnedDown.has({ at, path, convention: each.convention }) === false
  return {
    here: here === null || here.convention === CODE ? null : here,
    press,
    offers: press === null ? proposed.filter(isPut) : [],
    putAway: press === null ? proposed.filter(each => !isPut(each)) : [],
    take: (wanted: Wanted) => void conventions.press(at, wanted),
    turnDown: ({ convention }: Proposal) => conventions.turnedDown.add({ at, path, convention }),
    askAgain: () => void conventions.askAgain(at, path),
    again: ({ wanted }: Press, into: Press['into']) => void conventions.press(at, wanted, into),
    dismiss: () => conventions.putAway(at, path),
    open: (declared: ConventionHere) => open(root, declared),
  }
}
export type ConventionAt = NonNullable<ReturnType<typeof useConvention>>

type Drawn = Readonly<{ convention: ConventionAt; tabIndex?: number | undefined }>

function Badge({
  here,
  convention,
  tabIndex,
  isExplained,
  onExplain,
}: Drawn & Readonly<{ here: ConventionHere; isExplained: boolean; onExplain: () => void }>) {
  const isInEffect = here.standing.kind === 'in-effect'
  const title = titleOf(here.convention, here.standing)
  return (
    <Button
      variant="ghost"
      size="compact"
      className="workspace-file-badge"
      data-in-effect={isInEffect}
      tabIndex={tabIndex}
      title={isInEffect ? `按「${title}」看` : `现在不能按「${title}」看`}
      aria-expanded={isInEffect ? undefined : isExplained}
      onClick={() => (isInEffect ? convention.open(here) : onExplain())}
    >
      {title}
    </Button>
  )
}

const Line = ({ kind, children }: Readonly<{ kind: string; children: ReactNode }>) => (
  <span className="workspace-file-line" data-line={kind}>
    {children}
  </span>
)

function Offer({ offer, convention, tabIndex }: Drawn & Readonly<{ offer: Proposal }>) {
  const { title, from, offer: words } = offer
  return (
    <Line kind="offer">
      <span className="workspace-file-words">
        {`像一个 ${title}`}
        {from === null ? null : <small>{`会先装上「${from.plugin}」`}</small>}
      </span>
      <Button
        variant="outline"
        size="compact"
        tabIndex={tabIndex}
        onClick={() => convention.take(offer)}
      >
        {words}
      </Button>
      <IconButton
        label={`不要，不再提「${words}」`}
        size="icon-compact"
        tabIndex={tabIndex}
        onClick={() => convention.turnDown(offer)}
      >
        <CloseIcon aria-hidden="true" />
      </IconButton>
    </Line>
  )
}

/** What is long is said on lines of its own, and with it what can be done about it. */
const Said = ({
  text,
  ...notice
}: Omit<InlineNoticeProps, 'children'> & Readonly<{ text: string }>) => (
  <Line kind="long">
    <InlineNotice {...notice} dismissLabel="收掉">
      <p>{text}</p>
    </InlineNotice>
  </Line>
)

const Going = ({ text }: Readonly<{ text: string }>) => (
  <Line kind="short">
    <LoadingIndicator size="sm" />
    <span className="workspace-file-words" role="status">
      {text}
    </span>
  </Line>
)

function Pressed({ press, convention }: Readonly<{ press: Press; convention: ConventionAt }>) {
  const { from } = press.wanted
  switch (press.kind) {
    case 'under-way':
      return <Going text={from === null ? '正在记下…' : `正在装上「${from.plugin}」并记下…`} />
    case 'unsure':
      return press.isAsking ? (
        <Going text="还在确认…" />
      ) : (
        <Said
          tone="unknown"
          text="还在确认：没有收到答复。"
          action={{ label: '再问一次', onClick: convention.askAgain }}
        />
      )
    case 'stopped': {
      const { text, canGoLocal, into } = press
      const action = canGoLocal
        ? { label: '只记在这台机器上', onClick: () => convention.again(press, 'local') }
        : { label: '再来一次', onClick: () => convention.again(press, into) }
      return <Said tone="caution" text={text} action={action} onDismiss={convention.dismiss} />
    }
  }
}

/** Why a declared directory is not seen by its convention, and what would help. */
function Explained({
  here: { path, convention: name },
  standing,
  convention,
}: Readonly<{ here: ConventionHere; standing: Trouble; convention: ConventionAt }>) {
  const stocked = standing.kind === 'not-installed' ? standing.stocked : null
  const install = ({ title, plugin, version }: NonNullable<typeof stocked>) =>
    convention.take({ path, convention: name, title, from: { plugin, version } })
  return (
    <Said
      tone="neutral"
      text={troubleWords(name, standing)}
      {...(stocked?.standing === 'absent' && {
        action: { label: '装上', onClick: () => install(stocked) },
      })}
    />
  )
}

/** On the row of a directory: what it is by its convention, what it looks like, and how far a press got. */
export function ConventionMark({
  convention,
  tabIndex,
  onExplain,
}: Drawn & Readonly<{ onExplain?: () => void }>) {
  const [isExplained, setExplained] = useState(false)
  const { here, press, offers } = convention
  return (
    <>
      {here === null ? null : (
        <Badge
          here={here}
          convention={convention}
          tabIndex={tabIndex}
          isExplained={isExplained}
          onExplain={() => {
            setExplained(!isExplained)
            if (!isExplained) onExplain?.()
          }}
        />
      )}
      {press !== null ? (
        <Pressed press={press} convention={convention} />
      ) : here !== null && here.standing.kind !== 'in-effect' && isExplained ? (
        <Explained here={here} standing={here.standing} convention={convention} />
      ) : null}
      {offers.map(offer => (
        <Offer key={offer.convention} offer={offer} convention={convention} tabIndex={tabIndex} />
      ))}
    </>
  )
}

/** What was turned down stays to be had from the menu of the row. */
export const turnedDownItems = (
  convention: ConventionAt | null,
  begin: (chosen: () => void) => () => void,
): ReactNode =>
  convention?.putAway.map(offer => (
    <DropdownMenuItem key={offer.convention} onSelect={begin(() => convention.take(offer))}>
      {offer.offer}
    </DropdownMenuItem>
  ))
