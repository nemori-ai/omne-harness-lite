import type { BrowserInput } from '@omne-harness/browser-protocol'
import { BackIcon, CloseIcon, IconButton, Input, RetryIcon } from '@omne-harness/ui-kit'
import { useEffect, useRef, useState } from 'react'
import type { Face } from '../model/tab-sight.ts'
import { addressOf } from '../model/typing.ts'
import { browserAddress } from '../parts.ts'

/** Where the page is and the ways out of it; they answer while the person has the page. */
export function PageBar({
  face,
  mine,
  onDo,
  onLeave,
}: Readonly<{
  face: Face | null
  mine: boolean
  onDo: (input: BrowserInput) => void
  /** The person is done with the bar and goes back to the page. */
  onLeave: () => void
}>) {
  const url = face?.url ?? ''
  const [typed, setTyped] = useState<string | null>(null)
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!mine) setTyped(null)
  }, [mine])
  const loading = face?.loading === true
  return (
    <form
      className="browser-bar"
      {...browserAddress.props}
      onSubmit={event => {
        event.preventDefault()
        if (typed === null || typed.trim() === '') return
        onDo({ act: 'visit', url: addressOf(typed) })
        setTyped(null)
        onLeave()
      }}
    >
      <IconButton
        label="后退"
        size="icon-compact"
        disabled={!mine || face?.back !== true}
        onClick={() => onDo({ act: 'back' })}
      >
        <BackIcon aria-hidden="true" />
      </IconButton>
      <IconButton
        label="前进"
        size="icon-compact"
        disabled={!mine || face?.forward !== true}
        onClick={() => onDo({ act: 'forward' })}
      >
        <BackIcon aria-hidden="true" className="rotate-180" />
      </IconButton>
      <IconButton
        label={loading ? '停止加载' : '重新加载'}
        size="icon-compact"
        disabled={!mine}
        onClick={() => onDo({ act: loading ? 'stop' : 'reload' })}
      >
        {loading ? <CloseIcon aria-hidden="true" /> : <RetryIcon aria-hidden="true" />}
      </IconButton>
      <Input
        ref={field}
        className="browser-address"
        aria-label="网址"
        placeholder={mine ? '输入网址，或要搜索的词' : ''}
        autoComplete="off"
        spellCheck={false}
        readOnly={!mine}
        value={typed ?? url}
        onFocus={event => {
          if (mine) event.currentTarget.select()
        }}
        onChange={event => setTyped(event.target.value)}
        onKeyDown={event => {
          if (event.key !== 'Escape' || typed === null) return
          event.stopPropagation()
          setTyped(null)
          onLeave()
        }}
      />
    </form>
  )
}
