import type { ToolSettingsDeclaration } from '@omne-harness/tool-contract'
import { adoption as vocabulary, tree } from './protocol.ts'

/** The setting the request source reads before admission: when a call that may go to the background moves there. */
export const BACKGROUND_AFTER_SETTING = 'backgroundAfterMs'
/** The setting the request source reads before admission: how long the foreground waits at most. */
export const FOREGROUND_SETTING = 'foregroundMs'
export const BACKGROUND_AFTER_DEFAULT_MS = 60_000

type Words = Readonly<{ after: string; limit: string; afterItem: string; limitItem: string }>

/** The two settings of a tool whose calls may go to the background; the words say what a call of this tool is. */
export function foregroundSettings(words: Words): ToolSettingsDeclaration {
  return {
    schema: {
      vocabulary,
      schema: tree({
        type: 'object',
        additionalProperties: false,
        properties: {
          [BACKGROUND_AFTER_SETTING]: { type: 'integer', minimum: 0 },
          [FOREGROUND_SETTING]: { type: 'integer', minimum: 1 },
        },
      }),
      descriptions: [
        { path: BACKGROUND_AFTER_SETTING, text: words.after },
        { path: FOREGROUND_SETTING, text: words.limit },
      ],
    },
    defaults: tree({ [BACKGROUND_AFTER_SETTING]: BACKGROUND_AFTER_DEFAULT_MS }),
    items: [
      {
        path: [BACKGROUND_AFTER_SETTING],
        category: 'preference',
        sensitive: false,
        presentation: {
          title: 'Move to background after',
          description: words.afterItem,
          impact: 'The next call reads the new value; a call already admitted keeps its own.',
          clear: 'The default of one minute applies again.',
          adoption: 'next-read',
          unit: 'ms',
        },
      },
      {
        path: [FOREGROUND_SETTING],
        category: 'preference',
        sensitive: false,
        presentation: {
          title: 'Foreground time limit',
          description: words.limitItem,
          impact: 'The next call reads the new value; a call already admitted keeps its own.',
          clear: 'The foreground waits without a limit again.',
          adoption: 'next-read',
          unit: 'ms',
        },
      },
    ],
  }
}
