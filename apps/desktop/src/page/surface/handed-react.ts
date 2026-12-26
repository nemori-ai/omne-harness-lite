import * as React from 'react'

type Stop = () => unknown
type Told = (error: unknown) => void
type Hook = typeof React.useEffect

/** Whom a drawing of a plugin tells of what it throws while it is taken away. */
export const LeavingTold = React.createContext<Told | undefined>(undefined)

const toNobody: Told = error => console.error('a drawing threw as it was taken away', error)

function quietly(leave: Stop, told: Told = toNobody): void {
  try {
    leave()
  } catch (error) {
    told(error)
  }
}

const lasting =
  (hook: Hook): Hook =>
  (effect, deps) => {
    const told = React.useContext(LeavingTold)
    hook(() => {
      const stop = effect()
      return typeof stop === 'function' ? () => quietly(stop, told) : undefined
    }, deps)
  }

const useSyncExternalStore: typeof React.useSyncExternalStore = (subscribe, ...reads) => {
  const told = React.useContext(LeavingTold)
  const follow = React.useCallback(
    (listener: () => void) => {
      const stop = subscribe(listener)
      return () => quietly(stop, told)
    },
    [subscribe, told],
  )
  return React.useSyncExternalStore(follow, ...reads)
}

const refs = new WeakMap<object, React.RefCallback<unknown>>()

function lastingRef(ref: React.RefCallback<unknown>): React.RefCallback<unknown> {
  const known = refs.get(ref)
  if (known !== undefined) return known
  const made: React.RefCallback<unknown> = at => {
    if (at === null) return quietly(() => ref(null))
    const stop = ref(at)
    return typeof stop === 'function' ? () => quietly(stop) : undefined
  }
  refs.set(ref, made)
  return made
}

const withLastingRef =
  <M extends (...args: never[]) => unknown>(make: M) =>
  (...[type, props, ...children]: [unknown, unknown, ...unknown[]]) => {
    const ref = (props as Readonly<{ ref?: unknown }> | null | undefined)?.ref
    const given =
      typeof ref === 'function'
        ? { ...(props as object), ref: lastingRef(ref as React.RefCallback<unknown>) }
        : props
    return make(...([type, given, ...children] as unknown as Parameters<M>))
  }

function lastingClass(Base: typeof React.Component): typeof React.Component {
  return class extends Base {
    constructor(props: object) {
      super(props)
      const leave = this.componentWillUnmount?.bind(this)
      if (leave !== undefined) this.componentWillUnmount = () => quietly(leave)
    }
  } as typeof React.Component
}

/** React as the code of a plugin is handed it. What throws while a drawing is taken away is told and goes no further:
 * React takes that to whatever is left around the drawing, which is the page, past every boundary that went with it. */
export const handedReact = Object.freeze({
  ...React,
  useEffect: lasting(React.useEffect),
  useLayoutEffect: lasting(React.useLayoutEffect),
  useInsertionEffect: lasting(React.useInsertionEffect),
  useSyncExternalStore,
  createElement: withLastingRef(React.createElement),
  cloneElement: withLastingRef(React.cloneElement),
  Component: lastingClass(React.Component),
  PureComponent: lastingClass(React.PureComponent),
}) as unknown as typeof React
