import type { ImBriefView } from '@omne-harness/im-protocol'
import type { Reader } from '@omne-harness/shell-contract'
import {
  AddIcon,
  Button,
  DeleteIcon,
  Disclosure,
  EditIcon,
  IconButton,
  InlineConfirm,
  InlineNotice,
} from '@omne-harness/ui-kit'
import { useCallback, useEffect, useState, useSyncExternalStore, type JSX } from 'react'
import type { Briefs, ImDriver, ImState, NotWritten } from '../model/im-driver.ts'
import type {
  HeldTools,
  Permissions,
  ToolsOpened,
  WorkspaceChoice,
  Workspaces,
} from '../model/lent.ts'
import { standingOf } from '../model/looks.ts'
import {
  briefPlaceOf,
  briefTerms,
  lookingText,
  notWrittenText,
  replyingText,
  standingText,
} from '../model/words.ts'
import { imBrief } from '../parts.ts'
import { BriefForm, type PickedFrom } from './brief-form.tsx'
import { ByItself } from './by-itself.tsx'
import type { Services } from './look-form.tsx'

export type Lent = Readonly<{
  tenant: string
  workspaces: Reader<Workspaces>
  permissions: Reader<Permissions>
}>

const NONE: readonly WorkspaceChoice[] = []
/** What could not be read is read again whenever somebody looks: nothing else would tell that it can be by now. */
function useWorkspaces({ tenant, workspaces: lent }: Lent): PickedFrom {
  const workspaces = useSyncExternalStore(lent.subscribe, lent.get)
  const [choices, setChoices] = useState<readonly WorkspaceChoice[] | null>(null)
  const look = useCallback(async (): Promise<void> => {
    const listing = await workspaces?.list(tenant).catch(() => null)
    if (listing?.kind === 'listed') setChoices(listing.choices)
  }, [tenant, workspaces])
  useEffect(() => {
    void look()
    return workspaces?.changed(() => void look())
  }, [look, workspaces])
  return { choices: choices ?? NONE, isUnread: choices === null, look: () => void look() }
}

const UNREAD: HeldTools = { kind: 'reading' }
const unread = { subscribe: () => () => {}, getSnapshot: () => UNREAD }
function useTools({ tenant, permissions: lent }: Lent) {
  const permissions = useSyncExternalStore(lent.subscribe, lent.get)
  const [opened, setOpened] = useState<ToolsOpened | null>(null)
  useEffect(() => {
    if (permissions === undefined) return
    const tools = permissions.open(tenant, 'tool')
    setOpened(tools)
    return () => {
      setOpened(null)
      tools.close()
    }
  }, [permissions, tenant])
  const { subscribe, getSnapshot } = opened ?? unread
  return { tools: opened, held: useSyncExternalStore(subscribe, getSnapshot) }
}

/** What the person linked besides, read where something of it is shown: a service that changed since is told of. */
function useServices(driver: ImDriver, isShown: boolean): Services {
  const [list, setList] = useState<Services['list']>(null)
  const look = useCallback(() => void driver.readServices().then(setList), [driver])
  useEffect(() => {
    if (isShown) look()
  }, [isShown, look])
  return { list, look }
}

type Reached = Readonly<{
  driver: ImDriver
  briefs: Briefs
  workspaces: PickedFrom
  services: Services
  tools: ToolsOpened | null
  held: HeldTools
}>

function Brief({
  brief,
  driver,
  briefs,
  workspaces,
  services,
  tools,
  held,
}: Reached & Readonly<{ brief: ImBriefView }>): JSX.Element {
  const [isEditing, setEditing] = useState(false)
  const [isRemoving, setRemoving] = useState(false)
  const [refused, setRefused] = useState<NotWritten | null>(null)
  const { title, shows } = briefPlaceOf(brief, workspaces.choices)
  const remove = async (): Promise<void> => {
    setRemoving(true)
    setRefused(await driver.removeBrief(brief))
    setRemoving(false)
  }
  return (
    <li className="im-brief" {...imBrief.props}>
      <div className="im-exchange-line">
        <p className="im-exchange-name">{title}</p>
        <span className="im-meta">{shows}</span>
        <IconButton
          label={`改 ${title} 的代答说明`}
          size="icon-compact"
          aria-expanded={isEditing}
          onClick={() => setEditing(!isEditing)}
        >
          <EditIcon aria-hidden="true" />
        </IconButton>
        <InlineConfirm
          aria-label={`撤掉 ${title} 的代答说明`}
          confirmLabel="撤掉"
          consequence="那里正在答的随即停下"
          tone="default"
          size="compact"
          pending={isRemoving}
          onConfirm={() => void remove()}
        >
          <DeleteIcon aria-hidden="true" />
        </InlineConfirm>
      </div>
      {refused === null ? null : (
        <InlineNotice tone={refused === 'unknown' ? 'unknown' : 'caution'}>
          {notWrittenText(refused)}
        </InlineNotice>
      )}
      {isEditing ? (
        <BriefForm
          driver={driver}
          brief={brief}
          account={brief.account}
          most={briefs.most}
          workspaces={workspaces}
          services={services}
          onDone={() => setEditing(false)}
        />
      ) : (
        <Disclosure label="写了什么">
          <p className="im-words">{brief.says}</p>
        </Disclosure>
      )}
      <ByItself
        label="自己回"
        item="reply"
        target={brief.target}
        tools={tools}
        held={held}
        says={replyingText}
      />
      {(brief.looks ?? []).map(look => (
        <ByItself
          key={look.target}
          label={`自己查「${look.name}」`}
          item="check"
          target={look.target}
          tools={tools}
          held={held}
          says={now => standingText(standingOf(look, services.list)) ?? lookingText(now)}
        />
      ))}
    </li>
  )
}

export type BriefListProps = Readonly<{
  driver: ImDriver
  state: ImState
  briefs: Briefs
  lent: Lent
}>

/** Who is answered in the name of the person, and how: nobody else is. */
export function BriefList({ driver, state, briefs, lent }: BriefListProps): JSX.Element {
  const [isWriting, setWriting] = useState(false)
  const workspaces = useWorkspaces(lent)
  const services = useServices(
    driver,
    briefs.list.some(({ looks = [] }) => looks.length > 0),
  )
  const reached = { driver, briefs, workspaces, services, ...useTools(lent) }
  const account = state.accounts.find(each => each.state === 'linked') ?? state.accounts[0]
  return (
    <>
      <ul className="im-terms">
        {briefTerms(briefs, state).map(line => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {briefs.list.length === 0 ? null : (
        <ul>
          {briefs.list.map(brief => (
            <Brief key={brief.id} brief={brief} {...reached} />
          ))}
        </ul>
      )}
      {account === undefined ? null : isWriting ? (
        <BriefForm
          driver={driver}
          brief={null}
          account={account.account}
          most={briefs.most}
          workspaces={workspaces}
          services={services}
          onDone={() => setWriting(false)}
        />
      ) : (
        <Button variant="outline" onClick={() => setWriting(true)}>
          <AddIcon aria-hidden="true" />
          写一份代答说明
        </Button>
      )}
    </>
  )
}
