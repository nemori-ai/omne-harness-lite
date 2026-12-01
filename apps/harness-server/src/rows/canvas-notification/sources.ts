import {
  eventTypeNameSchema,
  sourceNameSchema,
  type SourceDeclaration,
} from '@omne-harness/notification-contract'

/** A pile on the canvas changed: who changed it and what was done. Nobody gets it unless they subscribe. */
export const CANVAS_PILES: SourceDeclaration = {
  name: sourceNameSchema.parse('canvas.piles'),
  label: '画布',
  types: [
    {
      name: eventTypeNameSchema.parse('changed'),
      label: '一叠变了',
      description: '画布上的一叠被改了。内容写是谁改的、做了什么。对象是这一叠。',
      kind: { kind: 'event' },
      subject: { presence: 'required', hint: '哪一叠' },
      subscribable: ['person', 'agent'],
      nameable: [],
      defaults: { person: 'off', agent: 'off' },
      external: false,
    },
  ],
}
