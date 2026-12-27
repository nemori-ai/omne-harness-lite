import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  IconButton,
  SwapIcon,
} from '@omne-harness/ui-kit'

export type WayOffered = Readonly<{ key: string; title: string; pick: () => void }>

/** The other ways to open the file; nothing to pick where there is one. */
export function OpenWith({
  ways,
  now,
  label = '用别的打开',
}: Readonly<{ ways: readonly WayOffered[]; now: string | null; label?: string }>) {
  if (ways.length < 2) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label={label} size="icon-compact">
          <SwapIcon aria-hidden="true" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup
          value={now ?? ''}
          onValueChange={key => ways.find(way => way.key === key)?.pick()}
        >
          {ways.map(({ key, title }) => (
            <DropdownMenuRadioItem key={key} value={key}>
              {title}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Several can draw it and none of them comes first: the person says which. */
export function AskWay({ ways }: Readonly<{ ways: readonly WayOffered[] }>) {
  return (
    <div className="omne-file-ask-way" role="group" aria-label="用哪一种打开">
      <p>这种文件有 {ways.length} 种画法，用哪一种打开？选过之后，同类文件都用它。</p>
      <div>
        {ways.map(({ key, title, pick }) => (
          <Button key={key} variant="outline" size="compact" onClick={pick}>
            {title}
          </Button>
        ))}
      </div>
    </div>
  )
}
