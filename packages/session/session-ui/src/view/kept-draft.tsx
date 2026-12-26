import type { UserAttachment } from '@omne-harness/session-protocol'
import { useEffect, useLayoutEffect, useSyncExternalStore, type RefObject } from 'react'
import type { ComposerDraftStore } from '../model/composer-drafts.ts'
import type { DraftSays } from '../model/draft-desk.ts'
import type { WordsEditor } from './words-editor.ts'

/** Keeps what is written here on this device, and puts here what was kept. */
export function useKeptDraft(
  drafts: ComposerDraftStore,
  scope: string | undefined,
  session: string,
  field: RefObject<WordsEditor | null>,
): DraftSays | null {
  const { desk } = drafts
  useLayoutEffect(() => {
    if (scope === undefined) return undefined
    const attach = (attachments: readonly UserAttachment[]) => {
      if (attachments.length > 0)
        drafts.giveBack(session, [...attachments, ...drafts.givenBack(session)])
    }
    return desk.show(scope, session, {
      restore: ({ words, attachments }) => {
        field.current?.start(words)
        attach(attachments)
      },
      putBack: ({ words, attachments }) => {
        field.current?.giveBack(words)
        attach(attachments)
      },
    })
  }, [drafts, desk, scope, session, field])
  useEffect(() => {
    const keep = () => {
      if (scope !== undefined) desk.attach(scope, session, drafts.read(session))
    }
    keep()
    const stop = drafts.subscribe(keep)
    return () => {
      stop()
      drafts.drop(session)
    }
  }, [drafts, desk, scope, session])
  return useSyncExternalStore(desk.subscribe, () =>
    scope === undefined ? null : desk.says(scope, session),
  )
}

const NOTHING_SAID: DraftSays = { note: null, lost: [], isKept: true }

export function DraftNotes({
  says,
  also,
}: Readonly<{ says: DraftSays | null; also: string | null }>) {
  const { note, lost, isKept } = says ?? NOTHING_SAID
  const lines = [
    ...[note, also].filter(each => each !== null),
    ...(lost.length === 0
      ? []
      : [`${lost.map(name => `「${name}」`).join('、')}还没传完，要重新放一次`]),
    ...(isKept ? [] : ['这份草稿没有存住，换会话会丢']),
  ]
  return lines.map(line => (
    <p className="omne-composer-note" role="status" key={line}>
      {line}
    </p>
  ))
}
