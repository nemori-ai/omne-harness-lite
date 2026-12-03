import { defineRenderPoint, type RenderPoint } from '@omne-harness/shell-contract'

/** A block of the result of a tool call, as the call's result holds it, with its content reference. */
export type ToolCallMediaSubject = Readonly<{ content: unknown }>

export const TOOL_CALL_MEDIA = 'tool.call-media'

export const toolCallMedia: RenderPoint<ToolCallMediaSubject> = defineRenderPoint({
  name: TOOL_CALL_MEDIA,
  title: '工具结果里的一块媒体',
  key: 'the kind of the block: image, voice or file',
  summary:
    'How a block of the result of a tool call that is not text is drawn outside the conversation, such as under a call a program made.',
  subject: 'content, the block as the result of the call holds it, with its content reference',
  example: [
    '{"point":"tool.call-media","key":"image","module":"picture.js","export":"picture"}',
    'picture.js:',
    'export const picture = ({ React }) => ({ subject }) =>',
    "  React.createElement('p', null, subject.content.kind)",
  ].join('\n'),
})
