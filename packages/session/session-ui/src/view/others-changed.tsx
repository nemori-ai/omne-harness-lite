import type { Reader } from '@omne-harness/shell-contract'
import { Button, DisclosureContent, DisclosureTrigger, InlineNotice } from '@omne-harness/ui-kit'
import {
  createContext,
  useContext,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import {
  landingWords,
  placeSaid,
  wordsOf,
  type ToldFile,
  type ToldLanding,
} from '../model/others-changed.ts'
import type { SessionWorkspaces } from '../model/session-workspaces.ts'

/** Opens a file of a workspace beside the session it is asked in, or answers why not, in words for a person. Whoever
 * knows workspaces gives it. */
export interface ToldFileOpener {
  open(
    at: Readonly<{ scope: string; session: string }>,
    file: Readonly<{ workspace: string; instance: string; name: string | null; path: string }>,
  ): Promise<string | null>
}

/** Without it the names of the files are words. */
const OpenToldFileContext = createContext<((file: ToldFile) => Promise<string | null>) | null>(null)

export function ToldFilesOpened({
  opener,
  workspaces,
  scope,
  children,
}: {
  readonly opener: Reader<ToldFileOpener>
  readonly workspaces: SessionWorkspaces
  readonly scope: string | undefined
  readonly children: ReactNode
}) {
  const given = useSyncExternalStore(opener.subscribe, opener.get)
  const open = useMemo(
    () =>
      given === undefined || scope === undefined
        ? null
        : async (file: ToldFile): Promise<string | null> => {
            const state = workspaces.peek(scope)?.getState().session
            return state?.kind === 'open'
              ? given.open({ scope, session: state.session }, file)
              : null
          },
    [given, workspaces, scope],
  )
  return <OpenToldFileContext.Provider value={open}>{children}</OpenToldFileContext.Provider>
}

type OnOpen = ((file: ToldFile) => void) | null

function FileName({ file, onOpen }: { readonly file: ToldFile; readonly onOpen: OnOpen }) {
  const name = placeSaid(file, file.path)
  return onOpen === null || file.how === 'removed' ? (
    name
  ) : (
    <Button variant="link" size="compact" className="omne-told-link" onClick={() => onOpen(file)}>
      {name}
    </Button>
  )
}

function One(given: { readonly file: ToldFile; readonly onOpen: OnOpen }) {
  const { before, after } = wordsOf(given.file)
  return (
    <>
      {before}
      <FileName {...given} />
      {after}
    </>
  )
}

/** Why the file asked for last was not opened. */
function useOpened() {
  const open = useContext(OpenToldFileContext)
  const [why, setWhy] = useState<string | null>(null)
  const latest = useRef(0)
  const ask = (file: ToldFile): void => {
    latest.current += 1
    const mine = latest.current
    setWhy(null)
    void open?.(file).then(said => {
      if (mine === latest.current) setWhy(said)
    })
  }
  return { why, ask: open === null ? null : ask }
}

/** One line for what the agent took in, and under it, once asked for, the rest of it. */
function Told({
  children,
  more,
  isWhole = false,
  why,
  rest,
}: {
  readonly children?: ReactNode
  readonly more: string | null
  /** What is pressed for the rest is all that is said. */
  readonly isWhole?: boolean
  readonly why: string | null
  readonly rest: () => ReactNode
}) {
  const [isOpen, setOpen] = useState(false)
  const id = useId()
  return (
    <div>
      <div className="omne-marker">
        <span>agent 感知到：{children}</span>
        {more === null ? null : (
          <DisclosureTrigger
            open={isOpen}
            controls={id}
            size="compact"
            className={isWhole ? 'omne-told-more omne-told-whole' : 'omne-told-more'}
            onToggle={() => setOpen(was => !was)}
          >
            {more}
          </DisclosureTrigger>
        )}
      </div>
      <div id={id}>
        <DisclosureContent open={isOpen}>
          {isOpen ? <ul className="omne-told-rest">{rest()}</ul> : null}
        </DisclosureContent>
      </div>
      {why === null ? null : (
        <InlineNotice tone="caution" className="omne-told-why">
          <p>{why}</p>
        </InlineNotice>
      )}
    </div>
  )
}

function FilesTold({ files }: { readonly files: readonly ToldFile[] }) {
  const { why, ask } = useOpened()
  const [first] = files
  if (first === undefined) return null
  return (
    <Told
      more={files.length === 1 ? null : `等 ${String(files.length)} 处`}
      why={why}
      rest={() =>
        files.slice(1).map((file, at) => (
          <li key={`${String(at)}:${file.path}`}>
            <One file={file} onOpen={ask} />
          </li>
        ))
      }
    >
      <One file={first} onOpen={ask} />
    </Told>
  )
}

function LandingTold({ landing }: { readonly landing: ToldLanding }) {
  const { why, ask } = useOpened()
  const { files, count, isAsked } = landing
  const unlisted = count - files.length
  const words = landingWords(landing)
  return (
    <Told
      more={isAsked ? null : words}
      isWhole
      why={why}
      rest={() => (
        <>
          {files.map(file => (
            <li key={file.path}>
              <FileName file={file} onOpen={ask} />
            </li>
          ))}
          {unlisted > 0 ? <li>{`还有 ${String(unlisted)} 个没有列出`}</li> : null}
        </>
      )}
    >
      {isAsked ? words : null}
    </Told>
  )
}

/** Where the agent took in that somebody else changed its files, or took out again what a line of work brought. */
export function OthersChanged({
  files,
  landings,
}: {
  readonly files: readonly ToldFile[]
  readonly landings: readonly ToldLanding[]
}) {
  return (
    <>
      <FilesTold files={files} />
      {landings.map((landing, at) => (
        <LandingTold key={at} landing={landing} />
      ))}
    </>
  )
}
