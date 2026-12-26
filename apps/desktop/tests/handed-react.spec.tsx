// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Item, TenantSpotFrame } from '../src/page/shell/item.tsx'
import { handedReact as React } from '../src/page/surface/handed-react.ts'

afterEach(cleanup)

const boom = (): never => {
  throw new Error('没有收拾好')
}

/** The page with one drawing of a plugin on it: what that plugin is told, and what reaches the page past it. */
function page(drawing: () => ReactNode) {
  const told: string[] = []
  const reached: unknown[] = []
  let round = 0
  const drawn = (isThere: boolean) => (
    <Item
      told={error => reached.push(error)}
      render={() => (
        <>
          <p>{`旁边的 ${String(round)}`}</p>
          {isThere ? (
            <TenantSpotFrame
              plugin="untidy"
              spot="s"
              // The shell makes this one anew each time it draws.
              onEventFailure={error => told.push(String(error))}
            >
              {drawing()}
            </TenantSpotFrame>
          ) : null}
        </>
      )}
    />
  )
  const view = render(drawn(true))
  return {
    told,
    reached,
    again() {
      round += 1
      view.rerender(drawn(true))
    },
    leave() {
      view.rerender(drawn(false))
      expect(screen.getByText(`旁边的 ${String(round)}`)).not.toBeNull()
    },
  }
}

type Props = Readonly<{ says: string }>
type Es5 = { props: Props; context: unknown; componentWillUnmount?: () => void }

/** As a compiler writes a class for browsers that have none. */
function es5(how: 'called' | 'called and let be' | 'reflected'): React.ComponentType<Props> {
  const Base = React.Component as unknown as { prototype: object } & ((
    this: unknown,
    ...given: unknown[]
  ) => Es5 | undefined)
  function Drawing(this: Es5, props: Props, context: unknown): Es5 {
    if (how === 'called and let be') {
      Base.call(this, props, context)
      return this
    }
    return how === 'reflected'
      ? (Reflect.construct(Base, [props, context], Object.getPrototypeOf(this).constructor) as Es5)
      : (Base.call(this, props, context) ?? this)
  }
  Drawing.prototype = Object.create(Base.prototype, {
    constructor: { value: Drawing, writable: true, configurable: true },
  }) as Es5
  Object.assign(Drawing.prototype as object, {
    render(this: Es5) {
      return this.props.says
    },
    componentWillUnmount: boom,
  })
  return Drawing as unknown as React.ComponentType<Props>
}

const CLASSES: Readonly<Record<string, () => React.ComponentType<Props>>> = {
  'a class': () =>
    class extends React.Component<Props> {
      override componentWillUnmount(): void {
        boom()
      }
      override render() {
        return this.props.says
      }
    },
  'a class with it as a field': () =>
    class extends React.Component<Props> {
      override componentWillUnmount = (): void => boom()
      override render() {
        return this.props.says
      }
    },
  'a class that sets it once it is there': () =>
    class extends React.PureComponent<Props> {
      override componentDidMount(): void {
        this.componentWillUnmount = () => boom()
      }
      override render() {
        return this.props.says
      }
    },
  'a class with private parts': () =>
    class extends React.Component<Props> {
      readonly #says = () => this.props.says
      override componentWillUnmount(): void {
        if (this.#says() === '画着') boom()
      }
      override render() {
        return this.#says()
      }
    },
  'a class compiled to a function': () => es5('called'),
  'a class compiled to a function that lets be what its base gives': () => es5('called and let be'),
  'a class compiled to Reflect.construct': () => es5('reflected'),
}

describe('what a drawing throws as it is taken away goes to the plugin it is of, and no further', () => {
  it.each(Object.keys(CLASSES))('%s', what => {
    const Drawing = CLASSES[what]!()
    const w = page(() => React.createElement(Drawing, { says: '画着' }))
    screen.getByText('画着')
    w.leave()
    expect(w.reached).toEqual([])
    expect(w.told).toEqual(['Error: 没有收拾好'])
  })

  it.each([
    ['called with nothing', (at: Element | null) => (at === null ? boom() : undefined)],
    ['the function it gave back', () => boom],
  ])('a ref: %s', (_, ref) => {
    const w = page(() => React.createElement('i', { ref: ref as never }, '画着'))
    w.leave()
    expect(w.reached).toEqual([])
    expect(w.told).toEqual(['Error: 没有收拾好'])
  })

  it('a ref to a class of its own, and one it fills by hand', () => {
    class Quiet extends React.Component<Props> {
      override render() {
        return this.props.says
      }
    }
    const leaving = (at: unknown) => (at === null ? boom() : undefined)
    const w = page(() => React.createElement(Quiet, { ref: leaving, says: '画着' } as never))
    w.leave()
    expect([w.reached, w.told]).toEqual([[], ['Error: 没有收拾好']])
    cleanup()
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const other = page(() =>
      React.createElement(function Filled() {
        React.useImperativeHandle(leaving, () => ({ is: 'mine' }))
        return '画着'
      }),
    )
    other.leave()
    expect(other.reached).toEqual([])
    quiet.mockRestore()
  })
})

describe('it is React in all else', () => {
  it('a class is given its props and its context as it is made', () => {
    const Place = React.createContext('外面')
    const made: unknown[] = []
    class Drawing extends React.Component<Props> {
      static override contextType = Place
      constructor(props: Props, context: unknown) {
        super(props, context)
        made.push([this.props.says, this.context, context])
        Object.defineProperty(this, 'twice', { get: () => `${this.props.says}${this.props.says}` })
      }
      declare readonly twice: string
      override render() {
        return this.twice
      }
    }
    page(() =>
      React.createElement(
        Place.Provider,
        { value: '里面' },
        React.createElement(Drawing, { says: '画着' }),
      ),
    )
    screen.getByText('画着画着')
    expect(made[0]).toEqual(['画着', '里面', '里面'])
    expect(new Drawing({ says: 'x' }, 'y')).toBeInstanceOf(React.Component)
  })

  it('a pure class is not drawn again for the same props', () => {
    let draws = 0
    class Drawing extends React.PureComponent<Props> {
      override render() {
        draws += 1
        return this.props.says
      }
    }
    const w = page(() => React.createElement(Drawing, { says: '画着' }))
    w.again()
    expect(draws).toBe(1)
  })

  it('the host drawing again draws no component again that has nothing new, and follows nothing anew', () => {
    const [follow, leave] = [vi.fn(), vi.fn()]
    let draws = 0
    const subscribe = (): (() => void) => {
      follow()
      return leave
    }
    const Still = React.memo(function Still() {
      draws += 1
      React.useEffect(() => leave, [])
      return React.useSyncExternalStore(subscribe, () => '画着')
    })
    const w = page(() => React.createElement(Still))
    for (let round = 0; round < 10; round += 1) w.again()
    expect([draws, follow.mock.calls.length, leave.mock.calls.length]).toEqual([1, 1, 0])
    w.leave()
    expect(leave).toHaveBeenCalledTimes(2)
  })

  it('what gives no function back to stop with is let be', async () => {
    const w = page(() =>
      React.createElement(function Loose() {
        React.useEffect((async () => undefined) as never, [])
        return React.useSyncExternalStore((() => undefined) as never, () => '画着')
      }),
    )
    await act(async () => undefined)
    w.leave()
    expect([w.reached, w.told]).toEqual([[], []])
  })

  it('there is no other React behind it', () => {
    const { default: other } = React as unknown as { default?: unknown }
    expect(other).toBe(React)
  })
})
