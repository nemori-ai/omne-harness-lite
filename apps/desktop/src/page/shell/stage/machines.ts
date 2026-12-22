/**
 * The seven machines of the login gate (visual-standard M15): the same seventy-two beans, each time in other seats
 * and joined another way. One crank angle drives a whole machine, so what moves in one place moves everywhere it is
 * joined. Plain geometry: no canvas, no clock.
 */
export type Point = readonly [x: number, y: number, z: number]
/** Two beans joined by one stroke of the given width. */
export type Link = readonly [from: number, to: number, width: number]
/** A stroke that hangs on a bean without another bean at its end. */
export type Post = readonly [bean: number, from: Point, to: Point, width: number]

export type Form = Readonly<{
  name: string
  quote: string
  yaw: number
  pitch: number
  lift: number
  shift?: number
  zoom: number
  links: readonly Link[]
  at(phi: number): readonly Point[]
  posts?(phi: number): readonly Post[]
}>

export type Bean = Readonly<{
  size: number
  long: number
  turn: number
  ink: number
  delay: number
  bow: number
}>

export const BEAN_COUNT = 72
export const TAU = Math.PI * 2
const { sin, cos, min, max, hypot, abs, pow, PI } = Math

const seeded = (from: number) => {
  let seed = from
  return (): number => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const random = seeded(20)
export const BEANS: readonly Bean[] = Array.from({ length: BEAN_COUNT }, () => ({
  size: 0.72 + random() * 0.6,
  long: 1.05 + random() * 0.45,
  turn: random() * PI,
  ink: 0.78 + random() * 0.22,
  delay: random(),
  bow: (random() - 0.5) * 2,
}))

const chain = (beans: readonly number[], width: number): Link[] =>
  beans.slice(1).map((to, i) => [beans[i]!, to, width])
const span = (from: number, count: number): number[] =>
  Array.from({ length: count }, (_, i) => from + i)
const ring = (from: number, count: number, width: number): Link[] =>
  chain([...span(from, count), from], width)

const SCATTERED: readonly Point[] = Array.from({ length: BEAN_COUNT }, () => {
  const a = random() * TAU
  const r = pow(random(), 0.62)
  return [cos(a) * r * 1.35, 0, sin(a) * r * 0.95]
})
export const scattered: Form = {
  name: '',
  quote: '',
  yaw: -0.35,
  pitch: 0.5,
  lift: 0.1,
  zoom: 1,
  links: [],
  at: () => SCATTERED,
}

// Ranks: eight files of nine. One order runs like a wave from the front rank to the back.
const rankAt = (i: number) => {
  const file = i % 9
  const rank = Math.floor(i / 9)
  return { file, rank, x: (file - 4) * 0.25, z: (rank - 3.5) * 0.36 }
}
const orderAt = (file: number, rank: number, phi: number): number =>
  pow(max(0, sin(phi - rank * 0.55 - file * 0.12)), 2)
const ranks: Form = {
  name: '兵阵',
  quote: '撒豆成兵。',
  yaw: 0.5,
  pitch: 0.4,
  lift: 0.07,
  shift: -0.03,
  zoom: 0.78,
  links: [],
  at: () =>
    span(0, BEAN_COUNT).map(i => {
      const { x, z } = rankAt(i)
      return [x, 0.3, z]
    }),
  posts: phi =>
    span(0, BEAN_COUNT).flatMap((i): Post[] => {
      const { file, rank, x, z } = rankAt(i)
      const spear = 0.02 + orderAt(file, rank, phi) * 0.72
      return [
        [i, [x, 0.262, z], [x, 0, z], 5.2],
        [i, [x + 0.07, 0, z], [x + 0.07, cos(spear) * 0.78, z + sin(spear) * 0.78], 1.15],
      ]
    }),
}

// The wooden kite: the crank pushes the shoulder, and the force passes rib by rib to the wing tip.
const WING = 1.3
const wingTilt = (phi: number, s: number, lag: number): number =>
  0.16 + 0.5 * sin(phi - 1.55 * s - lag) * (0.5 + 0.5 * s)
function wingHeights(phi: number, lag: number): number[] {
  const heights = [0]
  for (let j = 1; j < 8; j += 1)
    heights.push(heights[j - 1]! + (WING / 7) * sin(wingTilt(phi, j / 7, lag)))
  return heights
}
function wing(phi: number, side: 1 | -1, bob: number): Point[] {
  const [lead, mid, trail]: [Point[], Point[], Point[]] = [[], [], []]
  const [front, middle, back] = [wingHeights(phi, 0), wingHeights(phi, 0.3), wingHeights(phi, 0.62)]
  let x = 0.07
  for (let j = 0; j < 8; j += 1) {
    const s = j / 7
    if (j > 0) x += (WING / 7) * cos(wingTilt(phi, s, 0))
    const z = -0.2 - 0.2 * sin(PI * pow(s, 0.8) * 0.8) + 0.46 * s * s
    const chord = 0.56 * pow(1 - s, 0.55) + 0.24
    lead.push([side * x, front[j]! + bob, z])
    if (j === 0) continue
    mid.push([side * x * 1.01, middle[j]! + bob, z + chord * 0.5])
    trail.push([side * x * (1.02 + 0.03 * s), back[j]! + bob, z + chord])
  }
  return [...lead, ...mid, ...trail]
}
const wingLinks = (o: number): Link[] => [
  ...chain(span(o, 8), 5.6),
  ...chain([o, ...span(o + 8, 7)], 1),
  ...chain(span(o + 15, 7), 1.7),
  ...span(1, 7).flatMap((j): Link[] => [
    [o + j, o + 7 + j, 2.6],
    [o + 7 + j, o + 14 + j, 1.9],
  ]),
]
const kite: Form = {
  name: '木鸢',
  quote: '墨子为木鸢，三年而成。',
  yaw: -0.66,
  pitch: 0.74,
  lift: 0.02,
  shift: 0.045,
  zoom: 0.98,
  at(phi) {
    const bob = 0.05 * sin(phi + 2.4)
    const crank = span(0, 12).map((k): Point => {
      const t = phi + (k * TAU) / 12
      return [0, bob - 0.02 + 0.17 * sin(t), 0.02 + 0.17 * cos(t)]
    })
    const spine = span(0, 8).map((k): Point => {
      const u = k / 7
      return [0, bob + 0.07 + 0.13 * sin(PI * u) - 0.1 * pow(1 - u, 4), -0.78 + 1.32 * u]
    })
    const tail = span(0, 5).map((k): Point => {
      const a = (k - 2) * 0.27
      const y = bob + 0.07 + 0.09 * sin(phi - 2.3) - abs(k - 2) * 0.012
      return [sin(a) * 0.46, y, 0.54 + cos(a) * 0.46]
    })
    const keel = span(0, 3).map((k): Point => [0, bob - 0.2 + 0.05 * abs(k - 1), -0.3 + 0.32 * k])
    return [...crank, ...spine, ...tail, ...keel, ...wing(phi, 1, bob), ...wing(phi, -1, bob)]
  },
  links: [
    ...ring(0, 12, 1.3),
    [0, 6, 0.8],
    [3, 9, 0.8],
    ...chain(span(12, 8), 7),
    ...span(20, 5).map((bean): Link => [19, bean, 2.2]),
    ...chain(span(20, 5), 0.8),
    [13, 25, 2],
    [25, 26, 2.6],
    [26, 27, 2.6],
    [27, 18, 2],
    [0, 29, 1.6],
    [6, 51, 1.6],
    [15, 28, 3.4],
    [15, 50, 3.4],
    ...wingLinks(28),
    ...wingLinks(50),
  ],
}

// The flowing horse: eight legs of real linkages (Jansen's proportions) walked by one crankshaft.
type Flat = readonly [x: number, y: number]
const meet = (
  p: Flat,
  a: number,
  q: Flat,
  b: number,
  pick: (u: Flat, v: Flat) => boolean,
): Flat => {
  const [dx, dy] = [q[0] - p[0], q[1] - p[1]]
  const d = hypot(dx, dy)
  const t = (a * a - b * b + d * d) / (2 * d)
  const h = Math.sqrt(max(0, a * a - t * t))
  const [mx, my] = [p[0] + (dx * t) / d, p[1] + (dy * t) / d]
  const u: Flat = [mx - (dy * h) / d, my + (dx * h) / d]
  const v: Flat = [mx + (dy * h) / d, my - (dx * h) / d]
  return pick(u, v) ? u : v
}
const HIP: Flat = [-38, -7.8]
const higher = (u: Flat, v: Flat): boolean => u[1] > v[1]
const lower = (u: Flat, v: Flat): boolean => u[1] < v[1]
const outer = (u: Flat, v: Flat): boolean => u[0] < v[0]
function leg(phi: number): readonly [crank: Flat, joints: readonly Flat[]] {
  const crank: Flat = [15 * cos(phi), 15 * sin(phi)]
  const c = meet(crank, 50, HIP, 41.5, higher)
  const e = meet(crank, 61.9, HIP, 39.3, lower)
  const d = meet(c, 55.8, HIP, 40.1, outer)
  const f = meet(d, 39.4, e, 36.7, outer)
  return [crank, [c, e, d, f, meet(f, 65.7, e, 49, lower)]]
}
const LEG_SCALE = 1 / 108
const LAYERS = [
  { z: -0.46, turn: 0, weight: 0.35 },
  { z: -0.3, turn: PI, weight: 0.5 },
  { z: 0.3, turn: PI / 2, weight: 0.8 },
  { z: 0.46, turn: (3 * PI) / 2, weight: 1.7 },
] as const
const legLinks = (o: number, side: number, weight: number): Link[] => {
  const [c, e, d, f, g] = span(o + 3 + side * 5, 5) as [number, number, number, number, number]
  const hip = o + 1 + side
  const joints: Link[] = [
    [o, c, 1.4],
    [o, e, 1.4],
    [c, hip, 1.8],
    [e, hip, 1.6],
    [c, d, 1.8],
    [d, hip, 1.8],
    [d, f, 1.6],
    [f, e, 1.6],
    [f, g, 2.2],
    [g, e, 2.2],
  ]
  return joints.map(([from, to, width]) => [from, to, width * weight])
}
const horse: Form = {
  name: '流马',
  quote: '木牛流马，皆出其意。',
  yaw: 0.42,
  pitch: 0.16,
  lift: 0.05,
  zoom: 0.92,
  at(phi) {
    const bob = 0.014 * sin(2 * phi)
    const nod = 0.05 * sin(phi)
    const legs = LAYERS.flatMap(({ z, turn }) => {
      const [crank, left] = leg(phi + turn)
      const [, right] = leg(PI - phi - turn)
      const put =
        (mirror: 1 | -1) =>
        ([x, y]: Flat): Point => [x * LEG_SCALE * mirror, y * LEG_SCALE, z]
      return [put(1)(crank), put(1)(HIP), put(-1)(HIP), ...left.map(put(1)), ...right.map(put(-1))]
    })
    const back = span(0, 6).map((k): Point => {
      const u = k / 5
      return [-0.62 + 1.2 * u, 0.5 + 0.09 * sin(PI * u) + bob + 0.05 * u, 0]
    })
    const neck = span(1, 5).map((k): Point => {
      const u = k / 5
      return [0.6 + 0.3 * u + nod * u * 0.5, 0.56 + 0.52 * u + bob - 0.05 * sin(PI * u), 0]
    })
    const head = (
      [
        [0.97, 1.2, 0.06],
        [0.97, 1.2, -0.06],
        [1.12, 1.06, 0],
        [1.36, 0.8, 0],
        [1.1, 0.84, 0],
      ] as const
    ).map(([x, y, z]): Point => [x + nod * 0.7, y + bob - nod * 0.5, z])
    const tail = span(1, 4).map((k): Point => {
      const u = k / 4
      return [-0.62 - 0.34 * pow(u, 0.7), 0.5 - 0.42 * u * u + bob, 0.1 * sin(phi - u * 1.8) * u]
    })
    return [...legs, ...back, ...neck, ...head, ...tail]
  },
  links: [
    ...LAYERS.flatMap(({ weight }, layer) =>
      [0, 1].flatMap(side => legLinks(layer * 13, side, weight)),
    ),
    ...chain(span(52, 6), 6.4),
    ...chain(span(57, 6), 5.6),
    [62, 63, 1.4],
    [62, 64, 1.4],
    [62, 65, 4],
    [65, 66, 3.6],
    [66, 67, 2.4],
    [67, 61, 2.6],
    ...chain([52, ...span(68, 4)], 3),
    ...chain([0, 13, 26, 39], 1),
    [53, 14, 1.2],
    [53, 27, 1.2],
    [56, 15, 1.2],
    [56, 28, 1.2],
    [54, 13, 0.9],
    [55, 26, 0.9],
  ],
}

// The dragon: each joint of the spine pushes the next, and the wave runs from the head to the tail.
const spineAt = (s: number, phi: number): Point => [
  -1.3 + 2.45 * s,
  0.34 * sin(phi + s * 6.6) * (0.55 + 0.45 * sin(PI * s)) + 0.34 * s * s - 0.08,
  0.42 * cos(phi * 0.5 + s * 5.2) * (1 - 0.35 * s),
]
/** The point beside the spine at `s`: `ahead` along it, `above` across it. */
function besideSpine(s: number, phi: number) {
  const a = spineAt(max(0, s - 0.01), phi)
  const b = spineAt(min(1, s + 0.01), phi)
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]]
  const l = hypot(dx, dy) || 1
  const p = spineAt(s, phi)
  return (ahead: number, above: number, z = 0): Point => [
    p[0] + (dx * ahead - dy * above) / l,
    p[1] + (dy * ahead + dx * above) / l,
    p[2] + z,
  ]
}
const FIN_COUNT = 14
const finAt = (k: number): number => 0.05 + (k / (FIN_COUNT - 1)) * 0.88
const DRAGON_HEAD = [
  [0.13, 0.15, 0],
  [0.32, 0.12, 0],
  [0.47, 0.04, 0],
  [0.13, -0.07, 0],
  [0.36, -0.13, 0],
  [-0.04, 0.3, 0.1],
  [-0.04, 0.3, -0.1],
  [-0.25, 0.42, 0.17],
  [-0.25, 0.42, -0.17],
] as const
const DRAGON_TAIL = [
  [-0.12, 0.05],
  [-0.26, 0.16],
  [-0.2, 0],
  [-0.36, 0.02],
  [-0.12, -0.05],
  [-0.25, -0.13],
] as const
const dragon: Form = {
  name: '游龙',
  quote: '婉若游龙。',
  yaw: -0.42,
  pitch: 0.2,
  lift: 0.03,
  zoom: 0.82,
  at(phi) {
    const girth = (k: number): number => pow(sin(PI * pow(finAt(k), 0.8)), 0.8)
    const mane = span(0, FIN_COUNT).map(k =>
      besideSpine(finAt(k), phi)(-0.055, 0.06 + 0.17 * girth(k)),
    )
    const belly = span(0, FIN_COUNT).map(k => besideSpine(finAt(k), phi)(0, -0.03 - 0.1 * girth(k)))
    const [head, tail] = [besideSpine(1, phi), besideSpine(0, phi)]
    const [x, y, z] = head(0, 0)
    return [
      ...span(0, 28).map(k => spineAt(k / 27, phi)),
      ...mane,
      ...belly,
      ...DRAGON_HEAD.map(([ahead, above, aside]) => head(ahead, above, aside)),
      [x + 0.3, y - 0.3 + 0.06 * sin(phi * 1.5), z + 0.16],
      ...DRAGON_TAIL.map(([ahead, above]) => tail(ahead, above)),
    ]
  },
  links: [
    ...span(1, 27).map((k): Link => [k - 1, k, 1.6 + 5.6 * sin(PI * min(1, k / 27 + 0.14) * 0.86)]),
    ...span(0, FIN_COUNT).flatMap((k): Link[] => {
      const joint = Math.round(finAt(k) * 27)
      return [
        [joint, 28 + k, 1.9],
        [joint, 42 + k, 1.4],
      ]
    }),
    ...chain(span(42, FIN_COUNT), 1.2),
    ...chain(span(28, FIN_COUNT), 0.9),
    [27, 56, 4],
    [56, 57, 3.4],
    [57, 58, 2.8],
    [27, 59, 3],
    [59, 60, 2.6],
    [56, 61, 2.2],
    [56, 62, 2.2],
    [61, 63, 1.6],
    [62, 64, 1.6],
    [58, 65, 1],
    [0, 66, 1.4],
    [66, 67, 1.1],
    [0, 68, 1.4],
    [68, 69, 1.1],
    [0, 70, 1.4],
    [70, 71, 1.1],
  ],
}

// The armillary sphere: three rings, one inside another, each at its own rate.
const POLE = 0.62
const tilted = ([x, y, z]: Point): Point => [
  x * cos(POLE) - y * sin(POLE),
  x * sin(POLE) + y * cos(POLE),
  z,
]
const sphere: Form = {
  name: '浑仪',
  quote: '妙尽璇机之正，作浑天仪。',
  yaw: 0.5,
  pitch: 0.26,
  lift: -0.03,
  zoom: 0.98,
  at(phi) {
    const around = (count: number, at: (a: number) => Point): Point[] =>
      span(0, count).map(k => at((k * TAU) / count))
    const turn = phi * 0.5 + 0.7
    const feet = (radius: number, y: number): Point[] =>
      span(0, 4).map(k => {
        const a = PI / 4 + (k * PI) / 2
        return [radius * cos(a), y, radius * sin(a)]
      })
    return [
      ...around(24, a => [0.96 * cos(a), 0.96 * sin(a), 0]),
      ...around(20, a =>
        tilted([0.78 * sin(a) * cos(turn), 0.78 * cos(a), 0.78 * sin(a) * sin(turn)]),
      ),
      ...around(16, a => tilted([0.58 * cos(a + phi), 0, 0.58 * sin(a + phi)])),
      tilted([0, 0.96, 0]),
      tilted([0, -0.96, 0]),
      [0, 0, 0],
      tilted([0.58 * cos(phi), 0, 0.58 * sin(phi)]),
      ...feet(0.3, -1),
      ...feet(0.66, -1.2),
    ]
  },
  links: [
    ...ring(0, 24, 4.6),
    ...ring(24, 20, 3.2),
    ...ring(44, 16, 2.4),
    [60, 62, 1.4],
    [62, 61, 1.4],
    [62, 63, 1.8],
    ...span(0, 4).flatMap((k): Link[] => [
      [64 + k, 68 + k, 4],
      [64 + k, 18, 2.6],
      [68 + k, 68 + ((k + 1) % 4), 2.6],
    ]),
  ],
}

// The water wheel: the wheel carries the buckets round, and the water leaves at the top by itself.
function dropAt(k: number, phi: number): Point {
  const u = (((k / 8 + phi / TAU / 1.4) % 1) + 1) % 1
  const z = 0.05 * ((k % 3) - 1)
  if (u < 0.22) return [0.38 + 0.7 * u, 0.86 - 5 * u * u, z]
  const along = (u - 0.22) / 0.78
  return [0.53 + 0.9 * along, 0.665 - 0.24 * along, z]
}
const mill: Form = {
  name: '水轮',
  quote: '水能利物，轮乃曲成。',
  yaw: 0.62,
  pitch: 0.18,
  lift: 0,
  zoom: 0.98,
  at(phi) {
    const rim = (radius: number, z: number, ahead = 0): Point[] =>
      span(0, 16).map(k => {
        const a = phi * 0.42 + (k * TAU) / 16 + ahead
        return [radius * cos(a) - 0.12, radius * sin(a), z]
      })
    return [
      ...rim(0.78, 0.2),
      ...rim(0.78, -0.2),
      ...rim(0.95, 0, 0.13),
      [-0.12, 0, 0.34],
      [-0.12, 0, -0.34],
      ...[0.36, -0.36].flatMap((z): Point[] => [
        [-0.52, -1.06, z],
        [0.28, -1.06, z],
        [-0.12, -0.56, z],
      ]),
      ...span(0, 8).map((k): Point => [0.5 + (0.92 * k) / 7, 0.6 - (0.24 * k) / 7, 0]),
      ...span(0, 8).map(k => dropAt(k, phi)),
    ]
  },
  links: [
    ...ring(0, 16, 4),
    ...ring(16, 16, 3),
    ...span(0, 16).flatMap((k): Link[] => [
      [k, 32 + k, 2],
      [16 + k, 32 + k, 1.6],
      ...(k % 2 === 1
        ? []
        : ([
            [k, 48, 2.2],
            [16 + k, 49, 1.7],
          ] satisfies Link[])),
    ]),
    [48, 49, 5],
    [50, 52, 3],
    [51, 52, 3],
    [52, 48, 4.4],
    [50, 51, 3],
    [53, 55, 2.6],
    [54, 55, 2.6],
    [55, 49, 3.8],
    [53, 54, 2.6],
    ...chain(span(56, 8), 4.4),
  ],
}

// The lotus: one stem pushes, the outer petals open first and the inner ones follow.
function petal(a: number, base: number, long: number, wide: number, open: number): Point[] {
  const at = (u: number, aside: number): Point => {
    const lean = open * (0.35 + 0.65 * u)
    const radius = base + long * u * sin(lean)
    const y = long * u * cos(lean) - 0.05 * open * u
    return [cos(a) * radius - sin(a) * aside, y, sin(a) * radius + cos(a) * aside]
  }
  return [at(0.52, -wide), at(0.52, wide), at(1, 0), at(0.5, 0)]
}
const lotus: Form = {
  name: '莲',
  quote: '中通外直，不蔓不枝。',
  yaw: 0.3,
  pitch: 0.42,
  lift: 0.1,
  zoom: 1.12,
  at(phi) {
    const open = (lag: number): number => 0.5 - 0.5 * cos(phi - lag)
    return [
      ...span(0, 8).flatMap(k => petal((k * TAU) / 8, 0.09, 0.98, 0.235, 0.42 + 0.98 * open(0))),
      ...span(0, 6).flatMap(k =>
        petal(((k + 0.5) * TAU) / 6, 0.06, 0.82, 0.19, 0.24 + 0.66 * open(0.55)),
      ),
      ...span(0, 6).map((k): Point => [0.12 * cos((k * TAU) / 6), 0.17, 0.12 * sin((k * TAU) / 6)]),
      [0, 0.02, 0],
      ...span(1, 9).map((k): Point => {
        const u = k / 9
        return [0.1 * sin(u * 2.4 + 0.2 * sin(phi)) * u, -1.05 * u, 0.04 * u]
      }),
    ]
  },
  links: [
    ...span(0, 14).flatMap((k): Link[] => {
      const o = k * 4
      const w = k < 8 ? 1 : 0.8
      return [
        [62, o, 2.6 * w],
        [62, o + 1, 2.6 * w],
        [o, o + 2, 3.6 * w],
        [o + 1, o + 2, 3.6 * w],
        [62, o + 3, 1.2 * w],
        [o + 3, o + 2, 1.2 * w],
      ]
    }),
    ...ring(56, 6, 2.2),
    ...span(56, 6).map((k): Link => [62, k, 1.2]),
    ...chain([62, ...span(63, 9)], 6),
  ],
}

export { ranks }
/** The machines a person can turn through, in order, each with the crank angle it looks best at. */
export const MACHINES: readonly Readonly<{ key: string; form: Form; pose: number }>[] = [
  { key: 'kite', form: kite, pose: 2.4 },
  { key: 'horse', form: horse, pose: 0.6 },
  { key: 'dragon', form: dragon, pose: 0.9 },
  { key: 'sphere', form: sphere, pose: 0.5 },
  { key: 'mill', form: mill, pose: 0.4 },
  { key: 'lotus', form: lotus, pose: 2.5 },
  { key: 'ranks', form: ranks, pose: 2.6 },
]
