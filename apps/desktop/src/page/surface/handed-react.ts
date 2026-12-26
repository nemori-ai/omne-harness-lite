import * as React from 'react'

type Told = (error: unknown) => void
type Hook = typeof React.useEffect
type Ref = React.RefCallback<unknown>

/** Whom a drawing of a plugin tells of what it throws while it is taken away. One place gives the same one always. */
export const LeavingTold = React.createContext<Told | undefined>(undefined)

export const toldAt = new WeakMap<Element, Told>()
const PLACE = '[data-omne-spot]'
const toldOf = new WeakMap<object, Told>()

const toNobody: Told = error => console.error('a drawing threw as it was taken away', error)

function quietly(leave: () => unknown, whom: () => Told | undefined): void {
  try {
    leave()
  } catch (error) {
    ;(whom() ?? toNobody)(error)
  }
}

const lastingStop = (stop: unknown, whom: () => Told | undefined): (() => void) | undefined =>
  typeof stop === 'function' ? () => quietly(() => stop() as unknown, whom) : undefined

const lasting =
  (hook: Hook): Hook =>
  (effect, deps) => {
    const told = React.useContext(LeavingTold)
    hook(() => lastingStop(effect(), () => told), deps)
  }

const useSyncExternalStore: typeof React.useSyncExternalStore = (subscribe, ...reads) => {
  const told = React.useContext(LeavingTold)
  const follow = React.useCallback(
    (listener: () => void) => lastingStop(subscribe(listener), () => told) as () => void,
    [subscribe],
  )
  return React.useSyncExternalStore(follow, ...reads)
}

function toldFrom(at: unknown): Told | undefined {
  if (!(at instanceof Element)) return typeof at === 'object' && at ? toldOf.get(at) : undefined
  const place = at.closest(PLACE)
  return place === null ? undefined : toldAt.get(place)
}

const refs = new WeakMap<object, Ref>()

function lastingRef<R>(ref: R): R {
  if (typeof ref !== 'function') return ref
  const known = refs.get(ref)
  if (known !== undefined) return known as R
  const own = ref as unknown as Ref
  let last: unknown
  const made: Ref = at => {
    if (at === null)
      return quietly(
        () => own(null),
        () => toldFrom(last),
      )
    last = at
    return lastingStop(own(at), () => toldFrom(at))
  }
  refs.set(ref, made)
  return made as R
}

const withLastingRef =
  <M extends (...args: never[]) => unknown>(make: M) =>
  (...[type, props, ...children]: [unknown, unknown, ...unknown[]]) => {
    const ref = (props as Readonly<{ ref?: unknown }> | null | undefined)?.ref
    const given = typeof ref === 'function' ? { ...(props as object), ref: lastingRef(ref) } : props
    return make(...([type, given, ...children] as unknown as Parameters<M>))
  }

const LEAVE = 'componentWillUnmount'

function toldHere(): Told | undefined {
  try {
    return React.use(LeavingTold)
  } catch {
    return undefined
  }
}

/** A function and no class, as a class compiled for old browsers calls its base plainly. What it gives back is `this` of
 * every class over it: a field written there goes through it, and what stands as it leaves is what runs. */
function lastingClass(Base: typeof React.Component): typeof React.Component {
  function Lasting(
    this: React.Component,
    ...given: [props: unknown, context: unknown]
  ): React.Component {
    Base.apply(this as never, given)
    let own: unknown
    const told = toldHere()
    Object.defineProperty(this, LEAVE, {
      configurable: true,
      get() {
        const leave: unknown = own ?? Reflect.get(Object.getPrototypeOf(this) as object, LEAVE)
        return lastingStop(typeof leave === 'function' ? leave.bind(this) : undefined, () => told)
      },
      set(next: unknown) {
        own = next
      },
    })
    const made = new Proxy(this, {
      defineProperty(target, key, how) {
        if (key !== LEAVE) return Reflect.defineProperty(target, key, how)
        own = how.value
        return true
      },
    })
    if (told !== undefined) for (const each of [this, made]) toldOf.set(each, told)
    return made
  }
  Lasting.prototype = Object.create(Base.prototype, {
    constructor: { value: Lasting, writable: true, configurable: true },
  }) as object
  return Lasting as unknown as typeof React.Component
}

/** React as the code of a plugin is handed it. What throws while a drawing is taken away is told and goes no further:
 * React takes that to whatever is left around the drawing, which is the page, past every boundary that went with it. */
export const handedReact = {
  ...React,
  useEffect: lasting(React.useEffect),
  useLayoutEffect: lasting(React.useLayoutEffect),
  useInsertionEffect: lasting(React.useInsertionEffect),
  useImperativeHandle: ((ref, ...rest) =>
    React.useImperativeHandle(lastingRef(ref), ...rest)) as typeof React.useImperativeHandle,
  useSyncExternalStore,
  // `react/jsx-runtime` is not wrapped: nothing resolves a bare name for the modules of a plugin, so none has the page's.
  createElement: withLastingRef(React.createElement),
  cloneElement: withLastingRef(React.cloneElement),
  Component: lastingClass(React.Component),
  PureComponent: lastingClass(React.PureComponent),
} as unknown as typeof React
Object.freeze(Object.assign(handedReact, { default: handedReact }))
