// What one thing looks like, said once: description, check and refusal are all computed from this declaration.
export type Leaf = 'text' | 'number' | 'integer' | 'boolean' | 'null' | 'json'

export type Shape = Readonly<
  | { kind: Leaf; says?: string }
  | { kind: 'pattern'; pattern: string; says: string }
  | { kind: 'literal'; values: readonly (string | number | boolean)[]; says?: string }
  | { kind: 'object'; fields: Readonly<Record<string, Field>>; says?: string }
  | { kind: 'record'; value: Shape; key?: Shape; says?: string }
  | { kind: 'array'; item: Shape; nonempty?: true; max?: number; says?: string }
  | { kind: 'one-of'; shapes: readonly Shape[]; says?: string }
  | { kind: 'function'; takes: readonly Param[]; gives: Shape; says?: string }
  | { kind: 'opaque'; name: string; says: string }
>

export type Field = Readonly<{ shape: Shape; optional?: true; since?: number; says?: string }>
export type Param = Readonly<{ name: string; shape: Shape }>

export type Path = readonly (string | number)[]

export type Misfit = Readonly<{ at: Path; given: string; allows: string }>

export type FunctionShape = Extract<Shape, { kind: 'function' }>
