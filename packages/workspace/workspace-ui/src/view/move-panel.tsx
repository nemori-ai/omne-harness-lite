import { Button, Input } from '@omne-harness/ui-kit'
import { useEffect, useRef } from 'react'
import { nameOf } from '../model/file-tree.ts'
import type { Asked } from '../model/tree-acts.ts'
import { SAID_ID, type RowDoing } from './row-acts.tsx'

/** Where to move something in its workspace, written as a path: what is before the name is ready to be typed over. */
export function MovePanel({
  asked: { path, text, isBusy },
  doing: { acts, go, cancel },
}: Readonly<{ asked: Asked; doing: RowDoing }>) {
  const field = useRef<HTMLInputElement>(null)
  const isRefused = acts.said !== null
  useEffect(() => {
    field.current?.focus()
    field.current?.setSelectionRange(0, path.lastIndexOf('/') + 1)
  }, [path])
  return (
    <form
      className="workspace-elsewhere"
      aria-label={`把「${nameOf(path)}」移动到`}
      onSubmit={event => {
        event.preventDefault()
        void go()
      }}
      onKeyDown={event => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
        event.preventDefault()
        event.stopPropagation()
        cancel()
      }}
    >
      <Input
        ref={field}
        aria-label="移动到哪个路径"
        aria-describedby={isRefused ? SAID_ID : undefined}
        aria-invalid={isRefused}
        spellCheck={false}
        readOnly={isBusy}
        value={text}
        onChange={event => acts.type(event.target.value)}
      />
      <div className="workspace-elsewhere-acts">
        <Button size="compact" type="submit" disabled={isBusy || text.trim() === ''}>
          {isBusy ? '在移' : '移到这里'}
        </Button>
        <Button size="compact" variant="ghost" disabled={isBusy} onClick={cancel}>
          不移了
        </Button>
      </div>
    </form>
  )
}
