import type { ToolSettingsDeclaration } from '@omne-harness/tool-contract'
import { modelsVocabulary, tree } from './protocol.ts'

/** The setting the request source reads before admission: when a call that waits in front moves to the background. */
export const MODELS_BACKGROUND_AFTER_SETTING = 'backgroundAfterMs'
export const MODELS_BACKGROUND_AFTER_DEFAULT_MS = 60_000
/** The two settings the request source reads to settle how a chat goes out: through the batch interface first, and for how long. */
export const MODELS_BATCH_FIRST_SETTING = 'batchFirst'
export const MODELS_BATCH_WAIT_SETTING = 'batchWaitMs'
export const MODELS_BATCH_WAIT_DEFAULT_MS = 600_000

export const modelsSettings: ToolSettingsDeclaration = {
  schema: {
    vocabulary: modelsVocabulary,
    schema: tree({
      type: 'object',
      additionalProperties: false,
      properties: {
        [MODELS_BATCH_FIRST_SETTING]: { type: 'boolean' },
        [MODELS_BATCH_WAIT_SETTING]: { type: 'integer', minimum: 60_000, maximum: 86_400_000 },
        [MODELS_BACKGROUND_AFTER_SETTING]: { type: 'integer', minimum: 0 },
      },
    }),
    descriptions: [
      {
        path: MODELS_BATCH_FIRST_SETTING,
        text: 'Whether a chat goes through the batch interface of the provider first: cheaper and slower. A model or a question it does not take goes as a normal request.',
      },
      {
        path: MODELS_BATCH_WAIT_SETTING,
        text: 'Milliseconds the batch interface is given before the same question goes out as a normal request.',
      },
      {
        path: MODELS_BACKGROUND_AFTER_SETTING,
        text: 'Milliseconds a chat or decide waits in the foreground before it moves to the background. The same call goes on there.',
      },
    ],
  },
  defaults: tree({
    [MODELS_BATCH_FIRST_SETTING]: false,
    [MODELS_BATCH_WAIT_SETTING]: MODELS_BATCH_WAIT_DEFAULT_MS,
    [MODELS_BACKGROUND_AFTER_SETTING]: MODELS_BACKGROUND_AFTER_DEFAULT_MS,
  }),
  items: [
    {
      path: [MODELS_BATCH_FIRST_SETTING],
      category: 'preference',
      sensitive: false,
      presentation: {
        title: '优先用批量接口（省钱，但更慢）',
        description: [
          'agent 用 Models 工具向其他对话模型提问时，先走批量接口。价格通常约为平时的一半，但可能要等几分钟甚至更久。',
          '适合不急的活，例如批量整理、离线评审；不适合你正等着结果的时候。',
          '可能多花钱：等到上限还没结果，会改走正常请求。原来那份不一定停得下来，可能照样收费，这一次就要付两份钱。',
          '内容会在供应商那里暂存，最长 30 天；取回结果后我们会请它删掉。',
          '不受影响：agent 自己的对话和思考。没有批量版、或批量并不划算的模型，以及带图片或文件的提问，照常走正常请求。',
        ].join('\n'),
        impact: '下一次提问按新值；已经发出的不变。',
        clear: '恢复缺省：关。',
        adoption: 'next-read',
      },
    },
    {
      path: [MODELS_BATCH_WAIT_SETTING],
      category: 'preference',
      sensitive: false,
      presentation: {
        title: '批量最多等多久',
        description:
          '从提交算起，到点改走正常请求。设得长，更容易等到低价结果；设得短，回退更快，但更容易付两份钱。实测 10 分钟内约 85% 能完成。',
        impact: '下一次提问按新值；已经发出的不变。',
        clear: '恢复缺省的 10 分钟。',
        adoption: 'next-read',
        unit: 'ms',
      },
    },
    {
      path: [MODELS_BACKGROUND_AFTER_SETTING],
      category: 'preference',
      sensitive: false,
      presentation: {
        title: '前台最多等多久',
        description:
          '等过这个时间，这次提问转到后台继续，agent 先做别的，结果到了再接着处理。它不会重发请求，也不会多花钱；与是否走批量无关。',
        impact: '下一次提问按新值；已经发出的不变。',
        clear: '恢复缺省的 60 秒。',
        adoption: 'next-read',
        unit: 'ms',
      },
    },
  ],
}
