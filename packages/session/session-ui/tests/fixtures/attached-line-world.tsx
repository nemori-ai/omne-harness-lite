import { act, fireEvent, screen, within } from '@testing-library/react'
import type {
  AttachedHere,
  DrbChoiceSource,
  PlaceTexts,
  WorkspaceChoice,
  WorkspaceChoiceSource,
} from '../../src/cordis.ts'
import { attachedWorld, placed } from './attached-world.ts'
import { createFakeClient } from './fake-client.ts'
import { mountModule, providerOf, TAKEN } from './shell.tsx'

export const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

export const choice = (name: string): WorkspaceChoice => ({
  workspace: `wsp_${name}`,
  instance: `wsi_${name}`,
  label: name,
  path: `/srv/${name}`,
  selectable: true,
  note: null,
})
export const workspaces: WorkspaceChoiceSource = {
  list: async () => ({ kind: 'listed', choices: ['shop', 'docs', 'admin'].map(choice) }),
}
export const drbs: DrbChoiceSource = {
  list: async () => ({
    kind: 'listed',
    choices: [{ drb: 'drb_1', label: '写论文', selectable: true, note: null }],
  }),
  title: async () => '写论文',
}
export const NAMED = { drb: 'drb_1', title: '写论文', named: true }

export async function settle(): Promise<void> {
  for (let twice = 0; twice < 2; twice += 1)
    await act(async () => {
      for (let round = 0; round < 8; round += 1) await Promise.resolve()
      await new Promise(resolve => setTimeout(resolve, 0))
    })
}

export const inSession = (
  { workspace, instance, subdirectory }: NonNullable<AttachedHere['places'][number]['at']>,
  name: string,
) => ({
  workspace,
  instance,
  subdirectory,
  name,
  writable: true,
  state: 'usable',
  directory: `/srv/${name}`,
  reason: null,
})

export type More = Readonly<{
  session?: object
  texts?: PlaceTexts
  open?: boolean
  older?: boolean
  drbPlace?: (drb: string) => { page: string; subject: string }
}>

/** A session open with this attached; the session's own answer follows what its keeper says. */
export async function world(first: AttachedHere, more: More = {}) {
  const fake = createFakeClient()
  const kept = attachedWorld(first, more.older)
  let here = first
  let session = more.session ?? {}
  const selects: Record<string, unknown>[] = []
  const answers: object[] = []
  const client = fake.client as unknown as Record<string, unknown>
  client['read-resource-selection'] = async () => {
    const { places, drb } = here
    const [only] = places
    const alone = only?.at ?? null
    const resource =
      drb !== null
        ? { kind: 'drb', drb: drb.drb }
        : alone === null
          ? null
          : { kind: 'workspace', workspace: alone.workspace, instance: alone.instance }
    return {
      outcome: 'succeeded',
      body: {
        resource,
        state: resource === null ? 'default' : 'attached',
        directory: '/srv/default',
        roots: [],
        reason: null,
        revision: '1',
        attached: places.flatMap(({ at, name }) => (at === null ? [] : [inSession(at, name)])),
        ...session,
      },
    }
  }
  client['select-resource'] = async (body: Record<string, unknown>) => {
    selects.push(body)
    return answers.shift() ?? { outcome: 'succeeded', body: { controlId: 'c', directory: null } }
  }
  const view = await mountModule(fake.client, TENANT, {
    ...(more.texts === undefined ? {} : { placeTexts: more.texts }),
    ...(more.drbPlace === undefined ? {} : { drbPlace: more.drbPlace }),
  })
  await act(async () => {
    providerOf(view.root, TAKEN.workspaceChoices).attach(workspaces)
    providerOf(view.root, TAKEN.drbChoices).attach(drbs)
    providerOf(view.root, TAKEN.attachedPlaces).attach(kept.source)
  })
  await settle()
  if (more.open !== false) {
    fireEvent.click(screen.getByRole('button', { name: /^新建会话/u }))
    ;(await fake.next('create-session')).answer({
      outcome: 'succeeded',
      body: { session: 'ses_a', recovered: false },
    })
    await settle()
  }
  const become = (next: AttachedHere, nextSession: object = {}): void => {
    here = next
    session = nextSession
    kept.become(next)
  }
  return { ...view, fake, ...kept, become, selects, selectAnswers: answers }
}
export type World = Awaited<ReturnType<typeof world>>

export const line = () => document.querySelector<HTMLElement>('.omne-attached')!
export const chips = () =>
  [...line().querySelectorAll('.omne-attached-chip')].map(
    chip => `${chip.querySelector('svg') === null ? '' : '*'}${chip.textContent ?? ''}`,
  )
export const composer = () => screen.getByRole('combobox', { name: '输入消息' })
export const field = () => screen.getByRole('combobox', { name: '换或挂工作区' })
export const foot = () => document.querySelector('.omne-place-foot > p')?.textContent
export const told = () => line().querySelector('[data-inline-notice]')?.textContent
export const plus = () => within(line()).getByRole('button', { name: '再挂一个工作区' })
export const option = (name: RegExp) => screen.getByRole('option', { name })

export async function menuOf(
  name: string,
): Promise<readonly (readonly [string | null, boolean])[]> {
  fireEvent.pointerDown(within(line()).getByRole('button', { name }), { button: 0, ctrlKey: false })
  await settle()
  return screen
    .getAllByRole('menuitem')
    .map(item => [item.textContent, item.getAttribute('aria-disabled') === 'true'] as const)
}
export async function choose(name: string, action: string): Promise<void> {
  await menuOf(name)
  // What stands under an action belongs to its name.
  fireEvent.click(screen.getByRole('menuitem', { name: (name: string) => name.startsWith(action) }))
  await settle()
}
export async function modO({ shell }: World, words?: string): Promise<void> {
  const action = shell.items('actions').find(each => each.id === 'session.workspaces')!
  await act(async () => void action.run(words))
  await settle()
}
export async function write(words: string): Promise<void> {
  fireEvent.change(document.activeElement!, { target: { value: words } })
  await settle()
}
export async function press(key: string, more: object = {}): Promise<void> {
  fireEvent.keyDown(document.activeElement!, { key, ...more })
  await settle()
}
export const shop = placed('shop')
export const docs = placed('docs')
export const reads = placed('api', { readonly: true })

export const again = (name: string) => within(line()).getByRole('button', { name })

/** The keeper says something changed, and it is read again: what is said soon after a read waits a moment. */
export async function retold(w: Pick<World, 'tell'>): Promise<void> {
  await act(async () => {
    w.tell()
    await new Promise(resolve => setTimeout(resolve, 450))
  })
  await settle()
}
