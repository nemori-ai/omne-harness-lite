import {
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@omne-harness/ui-kit'
import type { LineDriver } from '../model/line-driver.ts'
import { useLine } from './use-line.ts'
import { WhatComes } from './next-choice.tsx'

/** In the `⋯` of a conversation that has no book: what it brings is read before it is chosen. */
export function OpenItem({ driver, onOpen }: Readonly<{ driver: LineDriver; onOpen: () => void }>) {
  const { read, line } = useLine(driver)
  if (read !== 'read' || line !== null) return null
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>打开长程</DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="long-run-paper">
        <div className="long-run-paper-words">
          <p>给要干上几天几周的事用。打开会替这段对话写下两样，开了不能关：</p>
          <WhatComes />
        </div>
        <DropdownMenuItem onSelect={onOpen}>给这段对话打开</DropdownMenuItem>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}
