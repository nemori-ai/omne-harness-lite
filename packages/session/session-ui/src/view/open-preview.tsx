import {
  ChoiceList,
  FileIcon,
  ChoiceRow,
  IconButton,
  Input,
  InlineNotice,
  LoadingState,
  OpenIcon,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@omne-harness/ui-kit'
import { useContext, useState } from 'react'
import { PreviewContext } from './preview.tsx'
import { previewKey } from '../model/preview-tabs.ts'
import { fileNote } from '../model/file-preview.ts'

const EMPTY = {
  local: '此会话尚无可打开的文件。',
  listed: '此会话尚无可打开的文件。',
  unknown: '这一页上没有可打开的文件。',
} as const

export function OpenPreview() {
  const preview = useContext(PreviewContext)
  const [open, setOpen] = useState(false)
  const [url, setUrl] = useState('')
  const [error, setError] = useState('')
  if (!preview) return null
  const files = [
    ...new Map(preview.files.map(file => [previewKey({ kind: 'file', file }), file])).values(),
  ]
  return (
    <Popover
      open={open}
      onOpenChange={next => {
        if (next) preview.refresh()
        setOpen(next)
      }}
    >
      <PopoverTrigger asChild>
        <IconButton ref={preview.opener} label="打开文件或网页">
          <FileIcon aria-hidden="true" />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent align="end" className="omne-preview-open" aria-label="打开文件或网页">
        <form
          onSubmit={event => {
            event.preventDefault()
            if (!preview.openWeb(url.trim())) {
              setError('请输入有效的 HTTP 或 HTTPS 网页地址。')
              return
            }
            setError('')
            setOpen(false)
          }}
        >
          <Input
            type="url"
            aria-label="网页地址"
            placeholder="https://"
            value={url}
            onChange={event => setUrl(event.target.value)}
          />
          <IconButton label="打开网页" type="submit">
            <OpenIcon aria-hidden="true" />
          </IconButton>
        </form>
        {error && <InlineNotice tone="caution">{error}</InlineNotice>}
        <p className="omne-preview-open-group">会话已交付的文件版本</p>
        {preview.listing === 'unknown' ? (
          <p role="status">现在读不到这个会话交付了哪些文件；下面是这一页上有的。</p>
        ) : null}
        {files.length > 0 ? null : preview.listing === 'reading' ? (
          <LoadingState label="正在读这个会话交付的文件…" />
        ) : (
          <p>{EMPTY[preview.listing]}</p>
        )}
        {files.length === 0 ? null : (
          <ChoiceList
            label="已交付文件版本"
            value={undefined}
            onValueChange={key => {
              const file = files.find(item => previewKey({ kind: 'file', file: item }) === key)
              if (file) {
                preview.openFile(file.source)
                setOpen(false)
              }
            }}
          >
            {files.map(file => (
              <ChoiceRow
                key={previewKey({ kind: 'file', file })}
                value={previewKey({ kind: 'file', file })}
                label={file.name}
                description={fileNote(file, files)}
              />
            ))}
          </ChoiceList>
        )}
      </PopoverContent>
    </Popover>
  )
}
