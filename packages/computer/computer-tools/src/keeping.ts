import type { ToolSettingsDeclaration } from '@omne-harness/tool-contract'
import { adoption as vocabulary, tree } from '@omne-harness/tool-definitions/authoring'

export const COMPUTER_RETURN_AFTER = 'returnAfterMinutes'
export const COMPUTER_RETURN_AFTER_DEFAULT = 30
/** The time a setting of so many minutes means: none for zero. */
export const windowReturnAfterMs = (minutes: number): number | null =>
  minutes === 0 ? null : minutes * 60_000

export const computerSettings: ToolSettingsDeclaration = {
  schema: {
    vocabulary,
    schema: tree({
      type: 'object',
      additionalProperties: false,
      properties: { [COMPUTER_RETURN_AFTER]: { type: 'integer', minimum: 0, maximum: 1_440 } },
    }),
    descriptions: [
      {
        path: COMPUTER_RETURN_AFTER,
        text: 'Minutes after which a window a person has, unlocked, and does nothing in goes back to the agent. 0: never.',
      },
    ],
  },
  defaults: tree({ [COMPUTER_RETURN_AFTER]: COMPUTER_RETURN_AFTER_DEFAULT }),
  items: [
    {
      path: [COMPUTER_RETURN_AFTER],
      category: 'preference',
      sensitive: false,
      presentation: {
        title: '没人动就交回',
        description:
          '你接管的一扇窗口，或 agent 请你帮忙的一扇，这么多分钟没人动，就自动交回给 agent。锁住的不会交回。填 0 表示从不自动交回。',
        impact:
          'A window a person takes from now on goes back to the agent after this many minutes.',
        clear: 'A window nobody touches goes back after thirty minutes again.',
        unit: '分钟',
        adoption: 'next-read',
      },
    },
  ],
}
