import {
  Component,
  useCallback,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { giveBack, heldFocus, type HeldFocus } from './kept-focus.ts'

type Thrown = Readonly<{ error: unknown }>

type FallbackProps = Readonly<{
  fallback: (thrown?: Thrown) => ReactNode
  fell: (error: unknown) => void
  children: ReactNode
}>

class Fallback extends Component<FallbackProps, Readonly<{ thrown?: Thrown }>> {
  override state: Readonly<{ thrown?: Thrown }> = {}

  static getDerivedStateFromError(error: unknown): Readonly<{ thrown: Thrown }> {
    return { thrown: { error } }
  }

  override componentDidCatch(error: unknown): void {
    this.props.fell(error)
  }

  override render(): ReactNode {
    const { thrown } = this.state
    return thrown === undefined ? this.props.children : this.props.fallback(thrown)
  }
}

function Put(props: { put: () => ReactNode }): ReactNode {
  return props.put()
}

const marks = new WeakMap<object, number>()
let minted = 0

function markOf(drawing: object): number {
  const held = marks.get(drawing)
  if (held !== undefined) return held
  minted += 1
  marks.set(drawing, minted)
  return minted
}

export type DrawnProps<D extends object> = Readonly<{
  watch: (listener: () => void) => () => void
  pick: () => D | undefined
  put: (drawing: D) => ReactNode
  fallback: (thrown?: Thrown) => ReactNode
  /** Told when the drawing threw while it drew, with the drawing that threw. */
  fell?: (drawing: D, error: unknown) => void
}>

/** Drawn by the drawing that stands, else by the fallback; focus the change takes away goes back to its part. */
export function Drawn<D extends object>({
  watch,
  pick,
  put,
  fallback,
  fell,
}: DrawnProps<D>): ReactNode {
  const held = useRef<HeldFocus | null>(null)
  const watching = useCallback(
    (listener: () => void) =>
      watch(() => {
        held.current = heldFocus(document)
        listener()
      }),
    [watch],
  )
  const drawing = useSyncExternalStore(watching, pick)
  useLayoutEffect(() => {
    const was = held.current
    held.current = null
    if (was !== null) giveBack(document, was)
  }, [drawing])
  if (drawing === undefined) return fallback()
  return (
    <Fallback key={markOf(drawing)} fallback={fallback} fell={error => fell?.(drawing, error)}>
      <Put put={() => put(drawing)} />
    </Fallback>
  )
}
