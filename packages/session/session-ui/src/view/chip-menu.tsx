import { DropdownMenuItem, PointMenu, type MenuPoint } from '@omne-harness/ui-kit'
import { useContext, useRef, useState, type RefObject } from 'react'
import type { ComposerDraftStore } from '../model/composer-drafts.ts'
import type { Chip } from '../model/words.ts'
import type { FileCopy } from '../points.ts'
import type { Exchanged } from './exchanged-chips.ts'
import { PointingContext } from './mention-picker.tsx'
import type { WordsEditor } from './words-editor.ts'

type Asked = Readonly<{ chip: Chip; at: MenuPoint; file: FileCopy }>
type Said = Readonly<{ text: string; stands: () => boolean }>

/** What can be done with a thing in the words: a copy of what a file has in it now goes along instead of it. */
export function useChipMenu(
  field: RefObject<WordsEditor | null>,
  drafts: ComposerDraftStore,
  session: string,
) {
  const pointing = useContext(PointingContext)
  const [asked, ask] = useState<Asked | null>(null)
  const [isOpen, setOpen] = useState(false)
  const [said, say] = useState<Said | null>(null)
  const chosen = useRef<(() => Promise<void>) | null>(null)
  const isIn = ({ pointed: { source, identity } }: Chip): boolean =>
    field.current
      ?.read()
      .chips.some(({ pointed }) => pointed.source === source && pointed.identity === identity) ===
    true
  const attach = async ({ chip, file }: Asked): Promise<void> => {
    const { pointed } = chip
    say(null)
    const holder = drafts.holderOf(session)
    const done = await holder?.attach(file, pointed)
    if (done !== undefined && 'id' in done) {
      if (field.current === null || drafts.holderOf(session) !== holder)
        holder?.keep(done.id, false)
      else field.current.leaveFor(done.id, chip)
    } else if (done?.reason !== null)
      say({
        text: `${pointed.shown} 没有换成附件：${done?.reason ?? '现在加不了附件'}`,
        stands: () => isIn(chip),
      })
  }
  return {
    said: said?.stands() === true ? said.text : null,
    hooks: {
      exchanged: ({ id, isAttached }: Exchanged) => drafts.holderOf(session)?.keep(id, isAttached),
      async asked(chip: Chip, place: MenuPoint) {
        const { pointed, from, to } = chip
        const { source, identity, version, shown } = pointed
        const at = { from, to }
        const isStill = field.current?.isStillSince() ?? (() => false)
        say(null)
        const file = await pointing?.copy({ source, identity, version, shown, at })
        if (!isStill()) return
        if (file == null || drafts.holderOf(session) === null)
          return say({ text: `${shown} 现在没有可换的`, stands: isStill })
        ask({ chip, at: place, file })
        setOpen(true)
      },
    },
    menu:
      asked === null ? null : (
        <PointMenu
          open={isOpen}
          at={asked.at}
          label={`「${asked.chip.pointed.shown}」能做的`}
          onClose={() => setOpen(false)}
          onClosed={() => {
            ask(null)
            field.current?.focus()
            void chosen.current?.()
            chosen.current = null
          }}
        >
          <DropdownMenuItem
            onSelect={() => {
              chosen.current = () => attach(asked)
            }}
          >
            换成附件
          </DropdownMenuItem>
        </PointMenu>
      ),
  }
}
