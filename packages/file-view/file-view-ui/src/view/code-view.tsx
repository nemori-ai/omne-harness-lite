import { CopyButton, IconButton, WrapIcon } from '@omne-harness/ui-kit'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { drawnEdits, drawnText } from '../model/file-text.ts'
import type { Chosen } from '../view-point.ts'
import type { CodeEditor } from './code-editor.ts'
import { PreviewTools } from './preview-tools.tsx'

/** The text in the code reader, which loads on first use; the plain text stands until it has. */
type CodeProps = Readonly<{
  text: string
  name: string
  language: string
  choose?: (chosen: Chosen | null) => void
}>

function Reader({ text, name, language, choose }: CodeProps) {
  const place = useRef<HTMLDivElement>(null)
  const [wrapped, setWrapped] = useState(true)
  const [editor, setEditor] = useState<CodeEditor | null>(null)
  const latest = useRef(text)
  const told = useRef(choose)
  useLayoutEffect(() => {
    told.current = choose
  })
  useEffect(() => {
    latest.current = text
    editor?.apply(drawnEdits(editor.text(), drawnText(text).text), { isOwn: true })
  }, [editor, text])
  useEffect(() => {
    let live = true
    let opened: CodeEditor | undefined
    void import('./code-editor.ts').then(
      ({ openCode }) => {
        if (!live || place.current === null) return
        opened = openCode(
          place.current,
          { text: latest.current, name, language, wrapped: true },
          null,
          chosen => told.current?.(chosen),
        )
        setEditor(opened)
      },
      () => undefined,
    )
    return () => {
      live = false
      opened?.destroy()
      setEditor(null)
      setWrapped(true)
    }
  }, [name, language])
  return (
    <>
      <PreviewTools>
        <IconButton
          label="自动换行"
          size="icon-compact"
          aria-pressed={wrapped}
          disabled={editor === null}
          onClick={() => {
            editor?.wrap(!wrapped)
            setWrapped(!wrapped)
          }}
        >
          <WrapIcon aria-hidden="true" />
        </IconButton>
        <CopyButton
          value={text}
          label="复制全文"
          copiedLabel="已复制"
          failedLabel="没有复制成"
          size="icon-compact"
        />
      </PreviewTools>
      <div ref={place} className="omne-media-code-reader" />
      {editor === null ? <pre className="omne-media-plain">{text}</pre> : null}
    </>
  )
}

/** A text as code: in the code reader, with line numbers, find, folding and the inks of its language. */
export function CodeView({ text, language, name, choose }: CodeProps) {
  return (
    <article aria-label={name} className="omne-media-code" data-language={language || 'text'}>
      <Reader text={text} name={name} language={language} {...(choose && { choose })} />
    </article>
  )
}
