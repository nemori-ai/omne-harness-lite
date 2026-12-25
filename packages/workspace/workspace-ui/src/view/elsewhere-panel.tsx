import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@omne-harness/ui-kit'
import { useEffect, useId, useRef, useSyncExternalStore } from 'react'
import type { AskedPlace, ElsewhereAsk } from '../model/elsewhere-ask.ts'
import { workspaceElsewhere } from '../parts.ts'

/** Where to put what a person typed: the workspace where there are several, and the path in it. */
function Asked({ ask, asked }: Readonly<{ ask: ElsewhereAsk; asked: AskedPlace }>) {
  const { choices, at, path, isSaving, said } = asked
  const field = useRef<HTMLInputElement>(null)
  const saidId = useId()
  useEffect(() => {
    const { current } = field
    if (current === null) return
    current.focus()
    const name = current.value.lastIndexOf('/') + 1
    current.setSelectionRange(name, current.value.length)
  }, [])
  return (
    <form
      {...workspaceElsewhere.props}
      className="workspace-elsewhere"
      aria-label="另存到"
      onSubmit={event => {
        event.preventDefault()
        void ask.put()
      }}
      onKeyDown={event => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
        event.preventDefault()
        event.stopPropagation()
        ask.cancel()
      }}
    >
      {choices.length > 1 ? (
        <Select
          value={at.instance}
          disabled={isSaving}
          onValueChange={instance => {
            const choice = choices.find(each => each.at.instance === instance)
            if (choice !== undefined) ask.change({ at: choice.at })
          }}
        >
          <SelectTrigger aria-label="哪个工作区">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            {choices.map(({ at: { instance }, label }) => (
              <SelectItem key={instance} value={instance}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
      <Input
        ref={field}
        aria-label="存在哪个路径"
        aria-describedby={said === null ? undefined : saidId}
        aria-invalid={said !== null}
        spellCheck={false}
        disabled={isSaving}
        value={path}
        onChange={event => ask.change({ path: event.target.value })}
      />
      <div className="workspace-elsewhere-acts">
        <Button size="compact" type="submit" disabled={isSaving || path.trim() === ''}>
          {isSaving ? '在存' : '存在这里'}
        </Button>
        <Button size="compact" variant="ghost" disabled={isSaving} onClick={ask.cancel}>
          不存了
        </Button>
      </div>
      {said === null ? null : (
        <p id={saidId} role="status">
          {said}
        </p>
      )}
    </form>
  )
}

/** Drawn with an open file, and empty until its workspace has something to ask. */
export function ElsewherePanel({ ask }: Readonly<{ ask: ElsewhereAsk }>) {
  const asked = useSyncExternalStore(ask.told.subscribe, ask.read)
  useEffect(() => () => ask.cancel(), [ask])
  return asked === null ? null : <Asked ask={ask} asked={asked} />
}
