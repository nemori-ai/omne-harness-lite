import { Slot } from 'radix-ui'
import { useRef } from 'react'

import { Input } from './input.tsx'

const DIRECTORY = { webkitdirectory: '' }

/** Picks files, or the files of a directory, with the control it is given; the file box of the browser is not seen. */
export function FilePicker({
  children,
  label,
  accept,
  multiple = false,
  directory = false,
  onPick,
}: {
  /** The one control that opens the choice. */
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
          // A box that still holds a file does not tell when the same one is picked again.
          currentTarget.value = ''
          if (files.length > 0) onPick(files)
        }}
      />
      <Slot.Root onClick={() => box.current?.click()}>{children}</Slot.Root>
    </>
  )
}
