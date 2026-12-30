import { Slot } from 'radix-ui'
import { useRef } from 'react'

import { Input } from './input.tsx'

const DIRECTORY = { webkitdirectory: '' }

export function FilePicker({
  children,
  label,
  accept,
  multiple = false,
  directory = false,
  onPick,
}: {
  readonly children: React.ReactElement
  readonly label?: string
  readonly accept?: string
  readonly multiple?: boolean
  readonly directory?: boolean
  readonly onPick: (files: readonly File[]) => void
}): React.JSX.Element {
  const box = useRef<HTMLInputElement>(null)
  return (
    <>
      <Input
        ref={box}
        type="file"
        hidden
        tabIndex={-1}
        aria-label={label}
        accept={accept}
        multiple={multiple}
        {...(directory ? DIRECTORY : {})}
        onChange={({ currentTarget }) => {
          const files = [...(currentTarget.files ?? [])]
          currentTarget.value = ''
          if (files.length > 0) onPick(files)
        }}
      />
      <Slot.Root onClick={() => box.current?.click()}>{children}</Slot.Root>
    </>
  )
}
