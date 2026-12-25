import { Button } from '@omne-harness/ui-kit'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { DraftMarks, FileViewer } from '../model/preview-files.ts'
import { previewTitle, type PreviewTab } from '../model/preview-tabs.ts'

const NO_MARKS: ReturnType<DraftMarks['read']> = new Map()
const noMarks: DraftMarks = {
  read: () => NO_MARKS,
  watch: () => () => undefined,
  kept: async () => true,
}

/** Which tabs have changes that are not saved, and the one that is not closed before the person said so. A tab waits for
 * what was typed in it to be kept. */
export function useTabDrafts(
  viewer: FileViewer | undefined,
  tabs: readonly PreviewTab[],
  shut: (key: string) => void,
) {
  const { read, watch, kept } = viewer?.drafts ?? noMarks
  const marks = useSyncExternalStore(watch, read)
  const [asking, ask] = useState<string | null>(null)
  const markOf = ({ target }: PreviewTab) =>
    target.kind === 'file' ? marks.get(target.file.source.identity) : undefined
  const latest = useRef(shut)
  useLayoutEffect(() => {
    latest.current = shut
  })
  const tabAsked = tabs.find(tab => tab.key === asking && markOf(tab) === 'only-here')
  return {
    drafts: new Set(tabs.filter(tab => markOf(tab) !== undefined).map(({ key }) => key)),
    ask,
    asked:
      tabAsked === undefined
        ? null
        : {
            name: previewTitle(tabAsked),
            close: () => shut(tabAsked.key),
            stay: () => ask(null),
          },
    close(key: string): void {
      const tab = tabs.find(each => each.key === key)
      if (tab?.target.kind !== 'file' || tab === tabAsked || markOf(tab) === undefined)
        return shut(key)
      void kept(tab.target.file.source.identity).then(isKept =>
        isKept ? latest.current(key) : ask(key),
      )
    },
  }
}

export type AskedToClose = Readonly<{ name: string; close: () => void; stay: () => void }>

export function CloseQuestion({ name, close, stay }: AskedToClose) {
  const staying = useRef<HTMLButtonElement>(null)
  useEffect(() => staying.current?.focus({ preventScroll: true }), [])
  return (
    <div className="omne-preview-asked" role="alertdialog" aria-label={`关掉 ${name}`}>
      <p>{name} 里没存的改动只在这个窗口里，这台设备没有收下。窗口一关就没了。</p>
      <div>
        <Button ref={staying} variant="outline" size="compact" onClick={stay}>
          先不关
        </Button>
        <Button variant="outline" size="compact" onClick={close}>
          关掉标签
        </Button>
      </div>
    </div>
  )
}
