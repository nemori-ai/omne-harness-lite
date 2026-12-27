import { createWorkPort, type WorkRead } from '@omne-harness/session-contract'

/** The work port of Session over what a test says of each session: it is asked how work stands, and sends nothing on. */
export const workPortReading = (read: (session: string) => object | 'none' | 'unavailable') => {
  const away = async () =>
    ({ failure: { kind: 'unavailable', owner: 'test', diagnostic: '' } }) as const
  const port = createWorkPort({
    callOf: () => null,
    read: async ({ session }) => read(session) as WorkRead,
    accept: away,
    fate: away,
    cancelRun: away,
  })
  return { of: () => port }
}
