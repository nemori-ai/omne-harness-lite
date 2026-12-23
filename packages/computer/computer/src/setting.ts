import { listChangesSchema } from '@omne-harness/computer-contract'

export const KEEP_OUT_ITEM = 'changes'

/** Where a tenant changes the list. Its words are part of what is stored: a tenant that has it never sees them changed. */
export const keepOutSettings = {
  providerId: 'computer',
  definitionId: 'keep-out',
  version: '1',
  groups: [
    {
      id: 'keep-out',
      parentId: null,
      title: '不许看也不许用的应用',
      description: 'agent 用电脑时，哪些应用一律不碰：不看，不读，不截，也不出现在它截的整屏图里。',
      order: 0,
    },
  ],
  items: [
    {
      id: KEEP_OUT_ITEM,
      groupId: 'keep-out',
      category: 'placement-identity',
      presentation: {
        title: '不许看也不许用的应用',
        description:
          '名单里的应用，agent 要看要用都会被拒绝，也不会来问人。密码管理器和系统的授权窗口不用加，一直就不许。装配给的那几项是为了分工，可以放开。',
        impact:
          '对 agent 的下一个动作起作用；它正拿着的窗口落进名单，就放手。截整屏时，名单里你加的应用不在图里，图上只说少了几个窗口。',
        clear: '回到装配给的名单。',
        adoption: 'next-read',
      },
      valueSchema: listChangesSchema,
      default: { kind: 'value', value: [] },
      merge: 'override',
      sensitivity: 'ordinary',
    },
  ],
} as const
