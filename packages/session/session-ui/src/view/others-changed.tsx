import type { Reader } from '@omne-harness/shell-contract'
import { Button, DisclosureContent, DisclosureTrigger } from '@omne-harness/ui-kit'
import {
  createContext,
  useContext,
  useId,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { placeSaid, wordsOf, type ToldFile } from '../model/others-changed.ts'
import type { SessionWorkspaces } from '../model/session-workspaces.ts'

/** Opens a file of a workspace beside the session it is asked in. Whoever knows workspaces gives it. */
export interface ToldFileOpener {
  open(
    at: Readonly<{ scope: string; session: string }>,
    file: Readonly<{ workspace: string; instance: string; name: string | null; path: string }>,
  ): void
}

/** Without it the names of the files are words. */
const OpenToldFileContext = createContext<((file: ToldFile) => void) | null>(null)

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
        : (file: ToldFile): void => {
            const state = workspaces.peek(scope)?.getState().session
            if (state?.kind === 'open') given.open({ scope, session: state.session }, file)
          },
    [given, workspaces, scope],
  )
  return <OpenToldFileContext.Provider value={open}>{children}</OpenToldFileContext.Provider>
}

function One({ file }: { readonly file: ToldFile }) {
  const open = useContext(OpenToldFileContext)
  const { before, after } = wordsOf(file)
  const name = placeSaid(file, file.path)
  return (
    <>
      {before}
      {open === null || file.how === 'removed' ? (
        name
      ) : (
        <Button variant="link" size="compact" className="omne-told-link" onClick={() => open(file)}>
          {name}
        </Button>
      )}
      {after}
    </>
  )
}

/** Where the agent took in that somebody else changed its files. */
export function OthersChanged({ files }: { readonly files: readonly ToldFile[] }) {
  const [isOpen, setOpen] = useState(false)
  const rest = useId()
  const [first] = files
  if (first === undefined) return null
  return (
    <div>
      <div className="omne-marker">
        <span>
          agent 感知到：
          <One file={first} />
        </span>
        {files.length === 1 ? null : (
          <DisclosureTrigger
            open={isOpen}
            controls={rest}
            size="compact"
            className="omne-told-more"
            onToggle={() => setOpen(was => !was)}
          >
            等 {files.length} 处
          </DisclosureTrigger>
        )}
      </div>
      <div id={rest}>
        <DisclosureContent open={isOpen}>
          {!isOpen ? null : (
            <ul className="omne-told-rest">
              {files.slice(1).map((file, at) => (
                <li key={`${String(at)}:${file.path}`}>
                  <One file={file} />
                </li>
              ))}
            </ul>
          )}
        </DisclosureContent>
      </div>
    </div>
  )
}
