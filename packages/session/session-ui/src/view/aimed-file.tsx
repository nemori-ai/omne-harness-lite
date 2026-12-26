import { useState, useSyncExternalStore } from 'react'
import type { DrawnFile, PreviewFile } from '../model/preview-files.ts'
import type { SaidMention } from '../model/said-mentions.ts'

type Aim = Readonly<{ mention: SaidMention }>

function Since({ source, version }: Readonly<{ source: PreviewFile['source']; version: string }>) {
  const facts = useSyncExternalStore(source.watch, source.facts)
  return facts.version === version ? null : <p role="status">点名之后变过</p>
}

/** The file that was opened from where it was pointed at stops at those lines, and says when it is another by now. */
export function useAim() {
  const [aim, aimAt] = useState<Aim | null>(null)
  const aimed = (file: PreviewFile): Pick<DrawnFile, 'ask' | 'goTo'> => {
    const mention = aim?.mention
    if (mention === undefined || file.mention?.()?.identity !== mention.identity) return {}
    const { version, lines } = mention
    return {
      ...(lines === undefined || aim === null ? {} : { goTo: { ...lines, turn: aim } }),
      ...(version === null
        ? {}
        : {
            ask: (
              <>
                <Since source={file.source} version={version} />
                {file.ask}
              </>
            ),
          }),
    }
  }
  return {
    aimAt: (mention: SaidMention) => aimAt({ mention }),
    aimed,
    /** It is opened another way: then not at the place somebody pointed at. */
    openedPlain: (file: PreviewFile) => {
      const identity = file.mention?.()?.identity
      aimAt(now => (now?.mention.identity === identity ? null : now))
    },
  }
}
