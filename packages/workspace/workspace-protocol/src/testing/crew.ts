import { KEPT_LANDING_MS, type FakeCopies } from './fake-copies.ts'

const CHECK = 'npm test'
const PASSED = { kind: 'passed', command: CHECK } as const
const BEFORE = `export function due(cart, coupon) {
  const sum = cart.reduce((all, { price }) => all + price, 0)
  return sum
}
`
const WITH_COUPON = BEFORE.replace(
  '  return sum\n',
  '  const off = coupon ? coupon.off : 0\n  return Math.max(0, sum - off)\n',
)
const WITH_SHIPPING = WITH_COUPON.replace(
  '  return Math.max(0, sum - off)\n',
  '  const paid = Math.max(0, sum - off)\n  return paid + shipping(paid)\n',
)
const WITH_TAX = WITH_SHIPPING.replace(
  '  return paid + shipping(paid)\n',
  '  return paid + shipping(paid) + tax(paid)\n',
)

export const CREW_STEPS = [
  'dispatched',
  'coupon-landed',
  'brought-along',
  'shipping-clashes',
  'shipping-landed',
  'tax-fails',
  'tax-landed',
  'shipping-undone',
  'shipping-again',
] as const
export type CrewStep = (typeof CREW_STEPS)[number]

/** Three lines on one shop, one step of the way after another: `through` goes on to that step and stops there. */
export function crewOf(fake: FakeCopies) {
  const lines = { coupon: '', shipping: '', tax: '' }
  const landings = { coupon: '', shipping: '', tax: '' }
  const byCoupon = () => [{ kind: 'named', landing: landings.coupon, name: '优惠券' }] as const
  const clash = () =>
    ({
      path: 'src/cart.ts',
      how: 'same-lines',
      lines: [3],
      with: byCoupon(),
      inCopy: 'own',
    }) as const
  const cart = { count: 1, first: ['src/cart.ts'] }

  const steps: Readonly<Record<CrewStep, () => void>> = {
    dispatched() {
      lines.coupon = fake.copy({ name: '优惠券' })
      lines.shipping = fake.copy({ name: '运费' })
      lines.tax = fake.copy({ name: '税' })
    },
    'coupon-landed'() {
      landings.coupon = fake.land(
        lines.coupon,
        {
          'src/cart.ts': [BEFORE, WITH_COUPON],
          'src/coupon.ts': [null, 'export const TEN = { off: 10 }\n'],
        },
        { about: '结算页能用优惠券了。', checked: PASSED },
      )
    },
    'brought-along'() {
      const nothing = { count: 0, first: [] }
      fake.took(lines.shipping, { files: nothing, by: [], notTaken: [clash()] })
      fake.took(lines.tax, { files: cart, by: byCoupon(), notTaken: [] })
    },
    'shipping-clashes'() {
      fake.sentBack(
        lines.shipping,
        { kind: 'clashing', count: 1, clashes: [{ ...clash(), inCopy: 'both' }] },
        [
          {
            path: 'src/cart.ts',
            how: 'same-lines',
            with: byCoupon(),
            inCopy: 'both',
            sides: {
              own: { line: 3, lines: ['  return sum + shipping(sum)'], more: 0 },
              theirs: {
                line: 3,
                lines: ['  const off = coupon ? coupon.off : 0', '  return Math.max(0, sum - off)'],
                more: 0,
              },
            },
          },
        ],
      )
    },
    'shipping-landed'() {
      const now = { line: 4, lines: WITH_SHIPPING.split('\n').slice(3, 5), more: 0 }
      landings.shipping = fake.land(
        lines.shipping,
        {
          'src/cart.ts': [WITH_COUPON, WITH_SHIPPING],
          'src/shipping.ts': [null, 'export const shipping = paid => (paid > 99 ? 0 : 8)\n'],
        },
        {
          about: '运费按折后的钱算。',
          checked: PASSED,
          settled: [{ path: 'src/cart.ts', with: byCoupon(), now }],
        },
      )
    },
    'tax-fails'() {
      fake.sentBack(lines.tax, {
        kind: 'check-failed',
        command: CHECK,
        brief: '31 条里 1 条没过',
        said: 'not ok 7 - tax is taken of what is paid\n',
      })
    },
    'tax-landed'() {
      landings.tax = fake.land(
        lines.tax,
        {
          'src/cart.ts': [WITH_SHIPPING, WITH_TAX],
          'src/tax.ts': [null, 'export const tax = paid => paid * 0.06\n'],
        },
        { about: '税按折后的钱算。', checked: PASSED },
      )
    },
    'shipping-undone'() {
      const atMs = fake.now()
      fake.stand(landings.shipping, { kind: 'out', atMs, untilMs: atMs + KEPT_LANDING_MS })
    },
    'shipping-again'() {
      fake.stand(landings.shipping, { kind: 'in', untilMs: fake.now() + KEPT_LANDING_MS })
    },
  }
  let done = 0

  return {
    lines,
    landings,
    through(step: CrewStep) {
      const until = CREW_STEPS.indexOf(step) + 1
      for (; done < until; done += 1) steps[CREW_STEPS[done]!]()
    },
  }
}
