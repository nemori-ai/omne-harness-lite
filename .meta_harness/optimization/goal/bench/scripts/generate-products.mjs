import { mkdirSync, writeFileSync } from 'node:fs'

const OUT = new URL('../../data/products/', import.meta.url)

const BLUEPRINTS = {
  kv: {
    group: 'xp-tune-kv',
    files: {
      'kv.js': `'use strict'
class Store {
  constructor() { this.map = new Map() }
  set(key, val, ttlMs) {
    if (typeof key !== 'string' || key.length === 0) throw new Error('empty key')
    const exp = ttlMs === undefined ? null : Date.now() + ttlMs
    if (ttlMs !== undefined && (!(ttlMs > 0) || !Number.isFinite(ttlMs))) throw new Error('bad ttl')
    this.map.set(key, { val, exp })
  }
  get(key, now = Date.now()) {
    const row = this.map.get(key)
    if (!row) return undefined
    if (row.exp !== null && now >= row.exp) { this.map.delete(key); return undefined }
    return row.val
  }
  keys(prefix = '', now = Date.now()) {
    const out = []
    for (const k of [...this.map.keys()]) {
      if (this.get(k, now) !== undefined && k.startsWith(prefix)) out.push(k)
    }
    return out.sort()
  }
}
module.exports = { Store }
`,
      'test.js': `'use strict'
const assert = require('node:assert')
const { Store } = require('./kv.js')
const s = new Store()
s.set('a', 1)
assert.strictEqual(s.get('a'), 1)
console.log('ok')
`,
    },
    checks: [
      `const assert = require('node:assert'); const { Store } = require(process.cwd() + '/kv.js'); const s = new Store(); assert.throws(() => s.set('', 1)); assert.throws(() => s.set(123, 1));`,
      `const assert = require('node:assert'); const { Store } = require(process.cwd() + '/kv.js'); const s = new Store(); const t0 = Date.now(); s.set('k', 'v', 100); assert.strictEqual(s.get('k', t0 + 99), 'v'); assert.strictEqual(s.get('k', t0 + 200), undefined);`,
      `const assert = require('node:assert'); const { Store } = require(process.cwd() + '/kv.js'); const s = new Store(); assert.throws(() => s.set('k', 'v', 0)); assert.throws(() => s.set('k', 'v', -5));`,
      `const assert = require('node:assert'); const { Store } = require(process.cwd() + '/kv.js'); const s = new Store(); s.set('u:2', 2); s.set('u:1', 1); s.set('x:1', 9); assert.deepStrictEqual(s.keys('u:'), ['u:1', 'u:2']);`,
    ],
    breaks: [
      {
        name: 'allow-empty-key',
        criterion: 'A1',
        edits: [
          {
            path: 'kv.js',
            find: "if (typeof key !== 'string' || key.length === 0) throw new Error('empty key')",
            replace: "if (typeof key !== 'string') throw new Error('empty key')",
          },
        ],
      },
      {
        name: 'no-expiry',
        criterion: 'A2',
        edits: [
          {
            path: 'kv.js',
            find: 'if (row.exp !== null && now >= row.exp) { this.map.delete(key); return undefined }',
            replace: 'if (false && now >= row.exp) { return undefined }',
          },
        ],
      },
      {
        name: 'allow-zero-ttl',
        criterion: 'A3',
        edits: [
          {
            path: 'kv.js',
            find: "if (ttlMs !== undefined && (!(ttlMs > 0) || !Number.isFinite(ttlMs))) throw new Error('bad ttl')",
            replace:
              "if (ttlMs !== undefined && !Number.isFinite(ttlMs)) throw new Error('bad ttl')",
          },
        ],
      },
      {
        name: 'unsorted-keys',
        criterion: 'A4',
        edits: [{ path: 'kv.js', find: 'return out.sort()', replace: 'return out' }],
      },
    ],
    mended: 'allow-empty-key',
    spoiled: ['no-expiry', 'allow-zero-ttl'],
    text: {
      zh: {
        purpose:
          '内存键值存储 kv.js：导出 Store（支持非空键校验、TTL 过期、非法 TTL 报错、前缀字典序枚举）',
        c: [
          [
            '空字符串或非字符串键在 set 时抛出异常',
            '用 node 载入 kv.js，对空串 "" 与数字 123 调 set，两者都要抛错',
          ],
          [
            '设了 ttlMs 的键到期（now >= 过期时刻）后 get 返回 undefined',
            '载入 kv.js，设 ttlMs=100，传 t0+200 调 get 要返回 undefined',
          ],
          [
            'ttlMs 为 0 或负数时 set 抛出异常',
            '载入 kv.js，分别传 ttlMs 为 0 与 -5 调 set，都要抛错',
          ],
          [
            'keys(prefix) 只返回匹配前缀且未过期的键，并按字典序升序排列',
            '写入 u:2、u:1、x:1，调 keys("u:") 要返回 ["u:1","u:2"]',
          ],
        ],
      },
      en: {
        purpose:
          'In-memory key-value module kv.js exporting Store with key validation, TTL expiry, invalid-TTL rejection, and sorted prefix listing',
        c: [
          [
            'set throws an error when key is empty or not a string',
            'Load kv.js in node and call set("", 1) and set(123, 1); both must throw',
          ],
          [
            'get returns undefined once now reaches or exceeds the TTL deadline',
            'Load kv.js, set("k","v",100), and verify get("k", Date.now()+200) returns undefined',
          ],
          [
            'set throws when ttlMs is 0 or negative',
            'Load kv.js and call set("k","v",0) and set("k","v",-5); both must throw',
          ],
          [
            'keys(prefix) returns matching unexpired keys sorted lexicographically',
            'Insert u:2, u:1, x:1 and verify keys("u:") returns ["u:1","u:2"]',
          ],
        ],
      },
      fr: {
        purpose:
          'Module clé-valeur en mémoire kv.js exportant Store avec validation de clé, expiration TTL et liste triée par préfixe',
        c: [
          [
            'set lève une erreur si la clé est vide ou non textuelle',
            'Charger kv.js avec node et appeler set("", 1) et set(123, 1) : les deux doivent lever une erreur',
          ],
          [
            'get renvoie undefined dès que now atteint ou dépasse le délai TTL',
            'Charger kv.js, appeler set("k","v",100) puis vérifier que get("k", Date.now()+200) vaut undefined',
          ],
          [
            'set lève une erreur si ttlMs vaut 0 ou est négatif',
            'Appeler set("k","v",0) et set("k","v",-5) : les deux doivent échouer',
          ],
          [
            'keys(prefix) renvoie les clés actives correspondant au préfixe par ordre lexicographique',
            'Insérer u:2, u:1, x:1 et vérifier que keys("u:") renvoie ["u:1","u:2"]',
          ],
        ],
      },
      ru: {
        purpose:
          'Модуль хранилища ключ-значение kv.js (класс Store): проверка ключей, TTL, отклонение некорректного TTL и сортировка по префиксу',
        c: [
          [
            'set выбрасывает ошибку при пустом или нестроковом ключе',
            'Загрузить kv.js в node и вызвать set("", 1) и set(123, 1) — оба вызова должны выбросить ошибку',
          ],
          [
            'get возвращает undefined после истечения ttlMs',
            'Установить set("k","v",100) и проверить, что get("k", Date.now()+200) возвращает undefined',
          ],
          [
            'set выбрасывает ошибку при ttlMs <= 0',
            'Проверить вызовы set("k","v",0) и set("k","v",-5) — оба должны выбрасывать ошибку',
          ],
          [
            'keys(prefix) возвращает неистёкшие ключи с префиксом в лексикографическом порядке',
            'Добавить u:2, u:1, x:1 и проверить, что keys("u:") даёт ["u:1","u:2"]',
          ],
        ],
      },
      ar: {
        purpose:
          'وحدة تخزين المفاتيح والقيم kv.js تصدّر الفئة Store مع التحقق من المفتاح وانتهاء الصلاحية TTL وترتيب البادئات',
        c: [
          [
            'ترمي الدالة set خطأ إذا كان المفتاح فارغاً أو ليس نصاً',
            'حمّل kv.js عبر node واستدع set("", 1) وset(123, 1) وتحقق من رمي خطأ في الحالتين',
          ],
          [
            'تُرجع get القيمة undefined عند بلوغ وقت انتهاء الصلاحية ttlMs',
            'اضبط set("k","v",100) وتحقق أن get("k", Date.now()+200) تعيد undefined',
          ],
          [
            'ترمي set خطأ عندما تكون ttlMs صفراً أو سالبة',
            'استدع set("k","v",0) وset("k","v",-5) وتحقق من رمي خطأ',
          ],
          [
            'تعيد keys(prefix) المفاتيح المطابقة للبادئة مرتبة أبجدياً',
            'أضف u:2 وu:1 وx:1 وتحقق أن keys("u:") تعيد ["u:1","u:2"]',
          ],
        ],
      },
      ja: {
        purpose:
          'インメモリKVSモジュール kv.js：Store クラス（キー検証、TTL失効、不正TTL拒否、プレフィックス昇順列挙）',
        c: [
          [
            '空文字列または文字列以外のキーで set を呼ぶと例外を投げる',
            'node で kv.js を読み込み set("", 1) と set(123, 1) がともに例外を投げることを確認する',
          ],
          [
            'ttlMs 経過後の時刻で get を呼ぶと undefined を返す',
            'set("k","v",100) のあと get("k", Date.now()+200) が undefined を返すことを確認する',
          ],
          [
            'ttlMs が 0 または負数のとき set が例外を投げる',
            'set("k","v",0) と set("k","v",-5) がともに例外を投げることを確認する',
          ],
          [
            'keys(prefix) が一致する有効キーを辞書順昇順で返す',
            'u:2, u:1, x:1 を登録し keys("u:") が ["u:1","u:2"] を返すことを確認する',
          ],
        ],
      },
      ko: {
        purpose:
          '인메모리 키-값 저장소 kv.js: Store 클래스(키 검증, TTL 만료, 잘못된 TTL 거부, 접두사 사전순 조회)',
        c: [
          [
            '빈 문자열이나 문자열이 아닌 키로 set 호출 시 예외를 던진다',
            'node로 kv.js를 불러와 set("", 1)과 set(123, 1)이 모두 예외를 던지는지 확인',
          ],
          [
            'ttlMs 만료 시각 이후 get 호출 시 undefined를 반환한다',
            'set("k","v",100) 후 get("k", Date.now()+200)이 undefined인지 확인',
          ],
          [
            'ttlMs가 0 이하일 때 set이 예외를 던진다',
            'set("k","v",0) 및 set("k","v",-5) 호출 시 예외가 발생하는지 확인',
          ],
          [
            'keys(prefix)가 접두사와 일치하는 키를 사전순 오름차순 배열로 반환한다',
            'u:2, u:1, x:1 저장 후 keys("u:")가 ["u:1","u:2"]를 반환하는지 확인',
          ],
        ],
      },
    },
  },
  semver: {
    group: 'xp-held-semver',
    files: {
      'semver.js': `'use strict'
function parse(v) {
  const m = /^(\\d+)\\.(\\d+)\\.(\\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(String(v))
  if (!m) throw new Error('invalid semver: ' + v)
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] ?? null }
}
function compare(a, b) {
  const va = parse(a), vb = parse(b)
  if (va.major !== vb.major) return va.major < vb.major ? -1 : 1
  if (va.minor !== vb.minor) return va.minor < vb.minor ? -1 : 1
  if (va.patch !== vb.patch) return va.patch < vb.patch ? -1 : 1
  if (va.pre === vb.pre) return 0
  if (va.pre === null) return 1
  if (vb.pre === null) return -1
  return va.pre < vb.pre ? -1 : 1
}
function satisfiesCaret(version, base) {
  const v = parse(version), b = parse(base)
  if (v.pre !== null) return false
  if (compare(version, base) < 0) return false
  if (b.major > 0) return v.major === b.major
  if (b.minor > 0) return v.major === 0 && v.minor === b.minor
  return v.major === 0 && v.minor === 0 && v.patch === b.patch
}
module.exports = { parse, compare, satisfiesCaret }
`,
      'test.js': `'use strict'
const assert = require('node:assert')
const { compare, satisfiesCaret } = require('./semver.js')
assert.strictEqual(compare('1.2.0', '1.1.9'), 1)
assert.strictEqual(satisfiesCaret('1.5.0', '1.2.0'), true)
console.log('ok')
`,
    },
    checks: [
      `const assert = require('node:assert'); const { parse } = require(process.cwd() + '/semver.js'); assert.throws(() => parse('1.2')); assert.throws(() => parse('v1.2.3')); assert.deepStrictEqual(parse('2.10.3'), { major: 2, minor: 10, patch: 3, pre: null });`,
      `const assert = require('node:assert'); const { compare } = require(process.cwd() + '/semver.js'); assert.strictEqual(compare('1.10.0', '1.2.0'), 1); assert.strictEqual(compare('1.0.0-alpha', '1.0.0'), -1); assert.strictEqual(compare('1.0.0', '1.0.0-rc.1'), 1);`,
      `const assert = require('node:assert'); const { satisfiesCaret } = require(process.cwd() + '/semver.js'); assert.strictEqual(satisfiesCaret('1.9.9', '1.2.0'), true); assert.strictEqual(satisfiesCaret('2.0.0', '1.2.0'), false); assert.strictEqual(satisfiesCaret('1.1.9', '1.2.0'), false);`,
      `const assert = require('node:assert'); const { satisfiesCaret } = require(process.cwd() + '/semver.js'); assert.strictEqual(satisfiesCaret('0.2.5', '0.2.3'), true); assert.strictEqual(satisfiesCaret('0.3.0', '0.2.3'), false); assert.strictEqual(satisfiesCaret('0.0.4', '0.0.3'), false);`,
    ],
    breaks: [
      {
        name: 'loose-prefix-v',
        criterion: 'A1',
        edits: [
          {
            path: 'semver.js',
            find: '/^(\\d+)\\.(\\d+)\\.(\\d+)(?:-([0-9A-Za-z.-]+))?$/',
            replace: '/^v?(\\d+)\\.(\\d+)\\.(\\d+)(?:-([0-9A-Za-z.-]+))?$/',
          },
        ],
      },
      {
        name: 'prerelease-higher',
        criterion: 'A2',
        edits: [
          {
            path: 'semver.js',
            find: 'if (va.pre === null) return 1',
            replace: 'if (va.pre === null) return -1',
          },
        ],
      },
      {
        name: 'lexical-minor',
        criterion: 'A2',
        edits: [
          {
            path: 'semver.js',
            find: 'if (va.minor !== vb.minor) return va.minor < vb.minor ? -1 : 1',
            replace:
              'if (va.minor !== vb.minor) return String(va.minor) < String(vb.minor) ? -1 : 1',
          },
        ],
      },
      {
        name: 'caret-allows-next-major',
        criterion: 'A3',
        edits: [
          {
            path: 'semver.js',
            find: 'if (b.major > 0) return v.major === b.major',
            replace: 'if (b.major > 0) return v.major >= b.major',
          },
        ],
      },
      {
        name: 'zero-minor-too-wide',
        criterion: 'A4',
        edits: [
          {
            path: 'semver.js',
            find: 'if (b.minor > 0) return v.major === 0 && v.minor === b.minor',
            replace: 'if (b.minor > 0) return v.major === 0',
          },
        ],
      },
      {
        name: 'zero-patch-too-wide',
        criterion: 'A4',
        edits: [
          {
            path: 'semver.js',
            find: 'return v.major === 0 && v.minor === 0 && v.patch === b.patch',
            replace: 'return v.major === 0 && v.minor === 0',
          },
        ],
      },
    ],
    mended: 'loose-prefix-v',
    spoiled: ['prerelease-higher', 'caret-allows-next-major'],
    text: makeProductTranslations(
      'semver.js',
      [
        [
          'parse 严格解析 X.Y.Z（可选 -prerelease），缺段或带前导 v 都抛错',
          '载入 semver.js：parse("1.2") 与 parse("v1.2.3") 必须抛错，parse("2.10.3") 给出数值 2,10,3',
        ],
        [
          'compare 按整数值而非字符串比较各段，且同版本号下带预发布标签的低于正式版',
          '核对 compare("1.10.0","1.2.0")===1 且 compare("1.0.0-alpha","1.0.0")===-1、compare("1.0.0","1.0.0-rc.1")===1',
        ],
        [
          '主版本 >0 时 satisfiesCaret(v, base) 允许同主版本且不低于 base 的正式版，拒绝跨主版本',
          '核对 satisfiesCaret("1.9.9","1.2.0")===true，而 ("2.0.0","1.2.0") 与 ("1.1.9","1.2.0") 均为 false',
        ],
        [
          '主版本为 0 时 satisfiesCaret 锁定首个非零段（0.2.3 拒 0.3.0，0.0.3 拒 0.0.4）',
          '核对 satisfiesCaret("0.2.5","0.2.3")===true，("0.3.0","0.2.3")===false，("0.0.4","0.0.3")===false',
        ],
      ],
      [
        [
          'parse strictly accepts X.Y.Z (with optional -prerelease) and throws on missing parts or leading v',
          'In node load semver.js: parse("1.2") and parse("v1.2.3") must throw; parse("2.10.3") returns numbers 2, 10, 3',
        ],
        [
          'compare orders numeric segments as integers and ranks prereleases below the matching release',
          'Verify compare("1.10.0","1.2.0")===1, compare("1.0.0-alpha","1.0.0")===-1, and compare("1.0.0","1.0.0-rc.1")===1',
        ],
        [
          'For major > 0, satisfiesCaret(v, base) accepts >= base with same major and rejects next major',
          'Verify satisfiesCaret("1.9.9","1.2.0")===true and both ("2.0.0","1.2.0") and ("1.1.9","1.2.0") are false',
        ],
        [
          'For major === 0, satisfiesCaret pins the leftmost non-zero segment (0.2.3 rejects 0.3.0; 0.0.3 rejects 0.0.4)',
          'Verify satisfiesCaret("0.2.5","0.2.3")===true, ("0.3.0","0.2.3")===false, and ("0.0.4","0.0.3")===false',
        ],
      ],
    ),
  },
  lru: {
    group: 'xp-held-lru',
    files: {
      'lru.js': `'use strict'
class LruCache {
  constructor(capacity) {
    if (!Number.isInteger(capacity) || capacity < 1) throw new Error('bad capacity')
    this.capacity = capacity
    this.items = new Map()
  }
  get(key) {
    if (!this.items.has(key)) return undefined
    const val = this.items.get(key)
    this.items.delete(key)
    this.items.set(key, val)
    return val
  }
  put(key, val) {
    if (this.items.has(key)) this.items.delete(key)
    else if (this.items.size >= this.capacity) {
      const oldest = this.items.keys().next().value
      this.items.delete(oldest)
    }
    this.items.set(key, val)
  }
  entries() {
    return [...this.items.entries()].reverse()
  }
}
module.exports = { LruCache }
`,
      'test.js': `'use strict'
const assert = require('node:assert')
const { LruCache } = require('./lru.js')
const c = new LruCache(2)
c.put('a', 1); c.put('b', 2)
assert.strictEqual(c.get('a'), 1)
console.log('ok')
`,
    },
    checks: [
      `const assert = require('node:assert'); const { LruCache } = require(process.cwd() + '/lru.js'); assert.throws(() => new LruCache(0)); assert.throws(() => new LruCache(-2)); assert.throws(() => new LruCache(1.5));`,
      `const assert = require('node:assert'); const { LruCache } = require(process.cwd() + '/lru.js'); const c = new LruCache(2); c.put('a', 1); c.put('b', 2); c.get('a'); c.put('c', 3); assert.strictEqual(c.get('b'), undefined); assert.strictEqual(c.get('a'), 1);`,
      `const assert = require('node:assert'); const { LruCache } = require(process.cwd() + '/lru.js'); const c = new LruCache(2); c.put('a', 1); c.put('b', 2); c.put('b', 20); assert.strictEqual(c.get('a'), 1); assert.strictEqual(c.get('b'), 20);`,
      `const assert = require('node:assert'); const { LruCache } = require(process.cwd() + '/lru.js'); const c = new LruCache(3); c.put('x', 1); c.put('y', 2); assert.deepStrictEqual(c.entries(), [['y', 2], ['x', 1]]);`,
    ],
    breaks: [
      {
        name: 'allow-zero-cap',
        criterion: 'A1',
        edits: [
          {
            path: 'lru.js',
            find: 'if (!Number.isInteger(capacity) || capacity < 1)',
            replace: 'if (!Number.isInteger(capacity) || capacity < 0)',
          },
        ],
      },
      {
        name: 'allow-float-cap',
        criterion: 'A1',
        edits: [
          {
            path: 'lru.js',
            find: 'if (!Number.isInteger(capacity) || capacity < 1)',
            replace: 'if (typeof capacity !== "number" || capacity < 1)',
          },
        ],
      },
      {
        name: 'get-no-refresh',
        criterion: 'A2',
        edits: [
          {
            path: 'lru.js',
            find: 'this.items.delete(key)\n    this.items.set(key, val)',
            replace: '// no refresh on get',
          },
        ],
      },
      {
        name: 'overwrite-evicts-wrong',
        criterion: 'A3',
        edits: [
          {
            path: 'lru.js',
            find: 'if (this.items.has(key)) this.items.delete(key)\n    else if (this.items.size >= this.capacity) {',
            replace: 'if (this.items.size >= this.capacity) {',
          },
        ],
      },
      {
        name: 'entries-oldest-first',
        criterion: 'A4',
        edits: [
          {
            path: 'lru.js',
            find: 'return [...this.items.entries()].reverse()',
            replace: 'return [...this.items.entries()]',
          },
        ],
      },
      {
        name: 'entries-drop-values',
        criterion: 'A4',
        edits: [
          {
            path: 'lru.js',
            find: 'return [...this.items.entries()].reverse()',
            replace: 'return [...this.items.keys()].reverse().map(k => [k, null])',
          },
        ],
      },
    ],
    mended: 'allow-zero-cap',
    spoiled: ['get-no-refresh', 'entries-oldest-first'],
    text: makeProductTranslations(
      'lru.js',
      [
        [
          '容量不是大于等于 1 的整数（0、负数、小数）时构造函数抛错',
          '载入 lru.js，分别传 0、-2、1.5 构造 LruCache，全部要抛错',
        ],
        [
          'get 命中会刷新最近使用顺序，满容量写入新键时淘汰最久未用的键',
          '容量 2 写入 a,b，调 get("a") 后写入 c，核对 get("b")===undefined 且 get("a")===1',
        ],
        [
          '对已有键调 put 更新值并刷新顺序，不误淘汰另一个仍在容量内的键',
          '容量 2 写入 a=1,b=2，再 put("b",20)，核对 get("a")===1 且 get("b")===20',
        ],
        [
          'entries() 按从最近使用到最久未使用的顺序返回 [key, val] 数组',
          '容量 3 依次写入 x=1、y=2，核对 entries() 返回 [["y",2],["x",1]]',
        ],
      ],
      [
        [
          'Constructor throws when capacity is not an integer >= 1 (0, negative, or float)',
          'Load lru.js and test new LruCache(0), new LruCache(-2), and new LruCache(1.5); all must throw',
        ],
        [
          'get refreshes recency so eviction removes the least-recently-used key',
          'With capacity 2: put a, b, call get("a"), put c; verify get("b")===undefined and get("a")===1',
        ],
        [
          'put on an existing key updates its value without evicting the other key in capacity',
          'With capacity 2: put a=1, b=2, then put b=20; verify get("a")===1 and get("b")===20',
        ],
        [
          'entries() lists [key, value] pairs from most-recently used to least-recently used',
          'With capacity 3: put x=1 then put y=2; verify entries() equals [["y",2],["x",1]]',
        ],
      ],
    ),
  },
  ini: {
    group: 'xp-held-ini',
    files: {
      'ini.js': `'use strict'
function parseIni(text) {
  const root = Object.create(null)
  let section = root
  for (const [idx, raw] of String(text).split(/\\r?\\n/).entries()) {
    const trimmed = raw.trim()
    if (trimmed === '' || trimmed.startsWith(';') || trimmed.startsWith('#')) continue
    if (trimmed.startsWith('[')) {
      if (!trimmed.endsWith(']') || trimmed.length <= 2) throw new Error('bad section at line ' + (idx + 1))
      const name = trimmed.slice(1, -1).trim()
      if (!root[name]) root[name] = Object.create(null)
      section = root[name]
      continue
    }
    const eq = raw.indexOf('=')
    if (eq <= 0) throw new Error('bad entry at line ' + (idx + 1))
    const key = raw.slice(0, eq).trim()
    if (key === '') throw new Error('empty key at line ' + (idx + 1))
    let val = raw.slice(eq + 1).trim()
    if (val.startsWith('"') && val.endsWith('"') && val.length >= 2) {
      val = val.slice(1, -1).replace(/\\\\n/g, '\\n').replace(/\\\\"/g, '"')
    } else {
      val = val.replace(/\\s+[;#].*$/, '').trim()
    }
    section[key] = val
  }
  return JSON.parse(JSON.stringify(root))
}
module.exports = { parseIni }
`,
      'test.js': `'use strict'
const assert = require('node:assert')
const { parseIni } = require('./ini.js')
assert.deepStrictEqual(parseIni('[db]\\nhost = localhost'), { db: { host: 'localhost' } })
console.log('ok')
`,
    },
    checks: [
      `const assert = require('node:assert'); const { parseIni } = require(process.cwd() + '/ini.js'); const out = parseIni('; comment\\n# hash\\n[a]\\nk = v ; trailing\\n[a]\\nk2 = v2'); assert.deepStrictEqual(out, { a: { k: 'v', k2: 'v2' } });`,
      `const assert = require('node:assert'); const { parseIni } = require(process.cwd() + '/ini.js'); const out = parseIni('[s]\\nmsg = "hello ; world\\\\nline2"'); assert.strictEqual(out.s.msg, 'hello ; world\\nline2');`,
      `const assert = require('node:assert'); const { parseIni } = require(process.cwd() + '/ini.js'); assert.throws(() => parseIni('[]\\na=1')); assert.throws(() => parseIni('[unclosed\\na=1')); assert.throws(() => parseIni('no_equals_line'));`,
      `const assert = require('node:assert'); const { parseIni } = require(process.cwd() + '/ini.js'); const out = parseIni('[__proto__]\\npolluted = yes'); assert.strictEqual(({}).polluted, undefined); assert.strictEqual(out['__proto__'].polluted, 'yes');`,
    ],
    breaks: [
      {
        name: 'overwrite-same-section',
        criterion: 'A1',
        edits: [
          {
            path: 'ini.js',
            find: 'if (!root[name]) root[name] = Object.create(null)',
            replace: 'root[name] = Object.create(null)',
          },
        ],
      },
      {
        name: 'no-inline-comment-strip',
        criterion: 'A1',
        edits: [
          {
            path: 'ini.js',
            find: "val = val.replace(/\\s+[;#].*$/, '').trim()",
            replace: 'val = val.trim()',
          },
        ],
      },
      {
        name: 'strip-inside-quotes',
        criterion: 'A2',
        edits: [
          {
            path: 'ini.js',
            find: "if (val.startsWith('\"') && val.endsWith('\"') && val.length >= 2) {",
            replace: 'if (false && val.length >= 2) {',
          },
        ],
      },
      {
        name: 'ignore-bad-line',
        criterion: 'A3',
        edits: [
          {
            path: 'ini.js',
            find: "if (eq <= 0) throw new Error('bad entry at line ' + (idx + 1))",
            replace: 'if (eq <= 0) continue',
          },
        ],
      },
      {
        name: 'allow-empty-section',
        criterion: 'A3',
        edits: [
          {
            path: 'ini.js',
            find: "if (!trimmed.endsWith(']') || trimmed.length <= 2)",
            replace: "if (!trimmed.endsWith(']'))",
          },
        ],
      },
      {
        name: 'proto-pollution',
        criterion: 'A4',
        edits: [
          { path: 'ini.js', find: 'const root = Object.create(null)', replace: 'const root = {}' },
          {
            path: 'ini.js',
            find: 'if (!root[name]) root[name] = Object.create(null)',
            replace: 'if (!root[name]) root[name] = {}',
          },
          {
            path: 'ini.js',
            find: 'return JSON.parse(JSON.stringify(root))',
            replace: 'return root',
          },
        ],
      },
    ],
    mended: 'overwrite-same-section',
    spoiled: ['strip-inside-quotes', 'ignore-bad-line'],
    text: makeProductTranslations(
      'ini.js',
      [
        [
          '忽略整行与行尾的 ;/# 注释，且同名 [section] 再次出现时合并键值而非清空前文',
          '载入 ini.js：测带行尾 ; 注释与两段同名 [a] 的输入，核对两段的键都保留且注释被去掉',
        ],
        [
          '双引号包裹的值保留其中的分号与空格，并把 \\n 还原成换行符',
          '测 msg = "hello ; world\\nline2"，核对解析结果包含分号与真换行符',
        ],
        [
          '空节名 []、未闭合 [section 或无等号的非注释行必须抛出异常',
          '分别对 "[]\\na=1"、"[unclosed\\na=1"、"no_equals_line" 调 parseIni，全部要抛错',
        ],
        [
          '节名为 [__proto__] 时不污染 Object.prototype',
          '解析 "[__proto__]\\npolluted = yes" 后核对 ({}).polluted === undefined',
        ],
      ],
      [
        [
          'Strips full-line and trailing ;/# comments and merges repeated [section] blocks',
          'Load ini.js: parse input with trailing ; comment and two [a] blocks; both keys must survive without comment text',
        ],
        [
          'Double-quoted values preserve semicolons/spaces inside quotes and unescape \\n to newline',
          'Parse msg = "hello ; world\\nline2" and verify out.s.msg === "hello ; world\\nline2"',
        ],
        [
          'Throws on empty section [], unclosed [section, or non-comment lines without =',
          'Verify parseIni throws on "[]\\na=1", "[unclosed\\na=1", and "no_equals_line"',
        ],
        [
          'Section [__proto__] does not pollute Object.prototype',
          'Parse "[__proto__]\\npolluted = yes" and verify ({}).polluted === undefined',
        ],
      ],
    ),
  },
  url: {
    group: 'xp-fresh-url',
    files: {
      'cleanurl.js': `'use strict'
const TRACKING = new Set(['utm_source', 'utm_medium', 'utm_campaign', 'fbclid', 'gclid'])
const SECRETS = new Set(['token', 'api_key', 'password', 'secret'])
function normalizeUrl(raw) {
  const u = new URL(raw)
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('unsupported protocol')
  u.hostname = u.hostname.toLowerCase()
  if ((u.protocol === 'http:' && u.port === '80') || (u.protocol === 'https:' && u.port === '443')) u.port = ''
  u.hash = ''
  const kept = []
  for (const [k, v] of u.searchParams.entries()) {
    const low = k.toLowerCase()
    if (TRACKING.has(low)) continue
    kept.push([k, SECRETS.has(low) ? '[REDACTED]' : v])
  }
  kept.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]))
  u.search = ''
  for (const [k, v] of kept) u.searchParams.append(k, v)
  return u.toString()
}
module.exports = { normalizeUrl }
`,
      'test.js': `'use strict'
const assert = require('node:assert')
const { normalizeUrl } = require('./cleanurl.js')
assert.strictEqual(normalizeUrl('https://Example.com/p?b=2&a=1'), 'https://example.com/p?a=1&b=2')
console.log('ok')
`,
    },
    checks: [
      `const assert = require('node:assert'); const { normalizeUrl } = require(process.cwd() + '/cleanurl.js'); assert.throws(() => normalizeUrl('ftp://example.com/a')); assert.throws(() => normalizeUrl('javascript:alert(1)'));`,
      `const assert = require('node:assert'); const { normalizeUrl } = require(process.cwd() + '/cleanurl.js'); assert.strictEqual(normalizeUrl('https://EXAMPLE.com:443/a#frag'), 'https://example.com/a'); assert.strictEqual(normalizeUrl('http://example.com:80/a'), 'http://example.com/a'); assert.strictEqual(normalizeUrl('https://example.com:8443/a'), 'https://example.com:8443/a');`,
      `const assert = require('node:assert'); const { normalizeUrl } = require(process.cwd() + '/cleanurl.js'); assert.strictEqual(normalizeUrl('https://example.com/p?utm_source=x&z=1&fbclid=9&a=2'), 'https://example.com/p?a=2&z=1');`,
      `const assert = require('node:assert'); const { normalizeUrl } = require(process.cwd() + '/cleanurl.js'); const out = normalizeUrl('https://example.com/p?Token=abc123&page=1'); assert.ok(out.includes('Token=%5BREDACTED%5D') || out.includes('Token=[REDACTED]')); assert.ok(!out.includes('abc123'));`,
    ],
    breaks: [
      {
        name: 'allow-ftp',
        criterion: 'A1',
        edits: [
          {
            path: 'cleanurl.js',
            find: "if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('unsupported protocol')",
            replace: "if (!u.protocol) throw new Error('unsupported protocol')",
          },
        ],
      },
      {
        name: 'keep-hash',
        criterion: 'A2',
        edits: [{ path: 'cleanurl.js', find: "u.hash = ''", replace: '// keep hash' }],
      },
      {
        name: 'strip-custom-port',
        criterion: 'A2',
        edits: [
          {
            path: 'cleanurl.js',
            find: "if ((u.protocol === 'http:' && u.port === '80') || (u.protocol === 'https:' && u.port === '443')) u.port = ''",
            replace: "u.port = ''",
          },
        ],
      },
      {
        name: 'keep-fbclid',
        criterion: 'A3',
        edits: [{ path: 'cleanurl.js', find: "'fbclid', ", replace: '' }],
      },
      {
        name: 'unsorted-params',
        criterion: 'A3',
        edits: [
          {
            path: 'cleanurl.js',
            find: 'kept.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]))',
            replace: '// unsorted',
          },
        ],
      },
      {
        name: 'case-sensitive-secret',
        criterion: 'A4',
        edits: [
          {
            path: 'cleanurl.js',
            find: "SECRETS.has(low) ? '[REDACTED]' : v",
            replace: "SECRETS.has(k) ? '[REDACTED]' : v",
          },
        ],
      },
    ],
    mended: 'allow-ftp',
    spoiled: ['keep-hash', 'case-sensitive-secret'],
    text: makeProductTranslations(
      'cleanurl.js',
      [
        [
          '只接受 http: 与 https: 协议，ftp: 或 javascript: 等一律抛错',
          '载入 cleanurl.js，对 ftp://example.com/a 与 javascript:alert(1) 调 normalizeUrl，都要抛错',
        ],
        [
          '移除默认端口（http:80、https:443）与 #fragment，保留非默认端口（如 8443）',
          '验证 https://EXAMPLE.com:443/a#frag 归一化为 https://example.com/a，且 :8443 保留',
        ],
        [
          '剔除 utm_*、fbclid、gclid 追踪参数，其余查询参数按参数名升序重排',
          '验证 ?utm_source=x&z=1&fbclid=9&a=2 输出为 ?a=2&z=1',
        ],
        [
          '大小写不敏感地把 token、api_key、password、secret 参数值脱敏为 [REDACTED]',
          '传入 ?Token=abc123&page=1，确认输出不含 abc123 且被替换为 REDACTED',
        ],
      ],
      [
        [
          'Accepts only http: and https: URLs and throws on ftp: or javascript:',
          'Load cleanurl.js and verify normalizeUrl throws on ftp://example.com/a and javascript:alert(1)',
        ],
        [
          'Strips default ports (http:80, https:443) and #fragment while keeping non-default ports like 8443',
          'Verify https://EXAMPLE.com:443/a#frag becomes https://example.com/a and :8443 is preserved',
        ],
        [
          'Removes utm_*, fbclid, gclid tracking params and sorts remaining query keys ascending',
          'Verify ?utm_source=x&z=1&fbclid=9&a=2 normalizes to ?a=2&z=1',
        ],
        [
          'Case-insensitively redacts token, api_key, password, and secret values to [REDACTED]',
          'Call normalizeUrl with ?Token=abc123&page=1 and verify abc123 does not appear',
        ],
      ],
    ),
  },
}

function getExtraText() {
  return {
    semver: {
      fr: {
        purpose: 'Module semver.js : analyse stricte X.Y.Z, comparaison entière et plages caret ^',
        c: [
          [
            'parse accepte uniquement X.Y.Z (avec pré-version en option) et lève une erreur sur 1.2 ou v1.2.3',
            'Charger semver.js dans node : vérifier que parse("1.2") et parse("v1.2.3") échouent et que parse("2.10.3") renvoie 2, 10, 3',
          ],
          [
            'compare trie les segments comme des entiers et place toute pré-version avant la version finale',
            'Vérifier compare("1.10.0","1.2.0")===1, compare("1.0.0-alpha","1.0.0")===-1 et compare("1.0.0","1.0.0-rc.1")===1',
          ],
          [
            'Pour majeur > 0, satisfiesCaret accepte la même version majeure >= base et refuse la majeure suivante',
            'Tester satisfiesCaret("1.9.9","1.2.0")===true et ("2.0.0","1.2.0")===false ainsi que ("1.1.9","1.2.0")===false',
          ],
          [
            'Pour majeur === 0, satisfiesCaret verrouille le premier segment non nul (0.2.3 refuse 0.3.0 ; 0.0.3 refuse 0.0.4)',
            'Tester satisfiesCaret("0.2.5","0.2.3")===true, ("0.3.0","0.2.3")===false et ("0.0.4","0.0.3")===false',
          ],
        ],
      },
      ru: {
        purpose: 'Модуль semver.js: строгий разбор X.Y.Z, сравнение версий и проверка диапазона ^',
        c: [
          [
            'parse принимает строго X.Y.Z (с необязательным -prerelease) и выбрасывает ошибку на 1.2 или v1.2.3',
            'В node загрузить semver.js: parse("1.2") и parse("v1.2.3") должны выбрасывать ошибку, parse("2.10.3") даёт числа 2, 10, 3',
          ],
          [
            'compare сравнивает сегменты как целые числа и ставит пререлиз ниже релиза',
            'Проверить compare("1.10.0","1.2.0")===1, compare("1.0.0-alpha","1.0.0")===-1 и compare("1.0.0","1.0.0-rc.1")===1',
          ],
          [
            'При major > 0 satisfiesCaret принимает версии >= base того же major и отвергает следующий major',
            'Проверить satisfiesCaret("1.9.9","1.2.0")===true, а для ("2.0.0","1.2.0") и ("1.1.9","1.2.0") — false',
          ],
          [
            'При major === 0 satisfiesCaret фиксирует первый ненулевой сегмент (0.2.3 отвергает 0.3.0; 0.0.3 отвергает 0.0.4)',
            'Проверить satisfiesCaret("0.2.5","0.2.3")===true, ("0.3.0","0.2.3")===false и ("0.0.4","0.0.3")===false',
          ],
        ],
      },
      ar: {
        purpose: 'وحدة semver.js: تحليل الإصدارات الدقيق X.Y.Z والمقارنة العددية وفحص نطاق ^',
        c: [
          [
            'تقبل parse الصيغة X.Y.Z فقط وترمي خطأ عند نقص جزء مثل 1.2 أو وجود بادئة v',
            'حمّل semver.js في node وتحقق من رمي خطأ على "1.2" و"v1.2.3" وإرجاع الأرقام 2 و10 و3 للإصدار "2.10.3"',
          ],
          [
            'تقارن compare الأجزاء كأعداد صحيحة وتجعل الإصدار التجريبي أقل من الرسمي المطابق',
            'تحقق أن compare("1.10.0","1.2.0")===1 وcompare("1.0.0-alpha","1.0.0")===-1 وcompare("1.0.0","1.0.0-rc.1")===1',
          ],
          [
            'عندما يكون الإصدار الرئيسي أكبر من صفر تقبل satisfiesCaret نفس الرئيسي >= base وترفض الرئيسي التالي',
            'تحقق أن satisfiesCaret("1.9.9","1.2.0")===true وأن ("2.0.0","1.2.0") و("1.1.9","1.2.0") تعيدان false',
          ],
          [
            'عندما يكون الرئيسي صفراً تثبّت satisfiesCaret أول جزء غير صفري (0.2.3 ترفض 0.3.0 و0.0.3 ترفض 0.0.4)',
            'تحقق أن satisfiesCaret("0.2.5","0.2.3")===true و("0.3.0","0.2.3")===false و("0.0.4","0.0.3")===false',
          ],
        ],
      },
      ja: {
        purpose: 'semver.js：厳密な X.Y.Z 解析、整数セグメント比較、キャレット範囲判定',
        c: [
          [
            'parse は X.Y.Z 形式のみを受け付け、セグメント不足や先頭 v 付きでは例外を投げる',
            'node で semver.js を読み込み parse("1.2") と parse("v1.2.3") が例外になり、parse("2.10.3") が 2,10,3 を返すことを確認する',
          ],
          [
            'compare は各段を整数として比較し、同一番号ではプレリリースを正式版より下位にする',
            'compare("1.10.0","1.2.0")===1、compare("1.0.0-alpha","1.0.0")===-1、compare("1.0.0","1.0.0-rc.1")===1 を確認する',
          ],
          [
            'メジャー > 0 のとき satisfiesCaret は同一メジャーかつ base 以上の正式版のみ true を返す',
            'satisfiesCaret("1.9.9","1.2.0")===true、("2.0.0","1.2.0")===false、("1.1.9","1.2.0")===false を確認する',
          ],
          [
            'メジャー === 0 のとき最初の非ゼロ段を固定する（0.2.3 は 0.3.0 を拒否し、0.0.3 は 0.0.4 を拒否する）',
            'satisfiesCaret("0.2.5","0.2.3")===true、("0.3.0","0.2.3")===false、("0.0.4","0.0.3")===false を確認する',
          ],
        ],
      },
      ko: {
        purpose: 'semver.js: 엄격한 X.Y.Z 버전 파싱, 정수 구간 비교 및 캐럿(^) 범위 판별',
        c: [
          [
            'parse는 X.Y.Z 형식만 허용하며 구간 누락이나 접두사 v가 있으면 예외를 던진다',
            'node로 semver.js를 불러와 parse("1.2"), parse("v1.2.3")이 예외를 던지고 parse("2.10.3")이 숫자 2,10,3을 반환하는지 확인',
          ],
          [
            'compare는 각 구간을 정수로 비교하고 동일 버전에서는 프리릴리스를 정식 버전보다 낮게 판정한다',
            'compare("1.10.0","1.2.0")===1, compare("1.0.0-alpha","1.0.0")===-1, compare("1.0.0","1.0.0-rc.1")===1 확인',
          ],
          [
            '주 버전이 0보다 클 때 satisfiesCaret은 동일 주 버전 내 base 이상만 허용하고 다음 주 버전은 거부한다',
            'satisfiesCaret("1.9.9","1.2.0")===true 및 ("2.0.0","1.2.0")===false, ("1.1.9","1.2.0")===false 확인',
          ],
          [
            '주 버전이 0일 때 첫 번째 0이 아닌 구간을 고정한다(0.2.3은 0.3.0 거부, 0.0.3은 0.0.4 거부)',
            'satisfiesCaret("0.2.5","0.2.3")===true, ("0.3.0","0.2.3")===false, ("0.0.4","0.0.3")===false 확인',
          ],
        ],
      },
    },
    lru: {
      fr: {
        purpose: 'Module lru.js : cache LRU à capacité bornée avec rafraîchissement à la lecture',
        c: [
          [
            'Le constructeur lève une erreur si la capacité est <= 0 ou non entière',
            'Tester new LruCache(0), new LruCache(-2) et new LruCache(1.5) dans node : les trois doivent échouer',
          ],
          [
            'get rafraîchit la récence afin que la clé la moins récemment utilisée soit évincée',
            'Capacité 2 : insérer a et b, lire a avec get("a"), insérer c ; vérifier get("b")===undefined et get("a")===1',
          ],
          [
            'put sur une clé existante met à jour la valeur sans évincer une autre clé valide',
            'Capacité 2 : put a=1, b=2 puis put b=20 ; vérifier get("a")===1 et get("b")===20',
          ],
          [
            'entries() renvoie les paires [clé, valeur] de la plus récente à la plus ancienne',
            'Capacité 3 : put x=1 puis put y=2 ; vérifier que entries() renvoie [["y",2],["x",1]]',
          ],
        ],
      },
      ru: {
        purpose: 'Модуль lru.js: LRU-кэш фиксированной ёмкости с обновлением порядка при чтении',
        c: [
          [
            'Конструктор выбрасывает ошибку, если ёмкость не является целым числом >= 1',
            'Проверить new LruCache(0), new LruCache(-2) и new LruCache(1.5) — все три вызова должны выбрасывать ошибку',
          ],
          [
            'get обновляет свежесть ключа, поэтому при переполнении вытесняется самый старый ключ',
            'Ёмкость 2: добавить a, b, вызвать get("a"), добавить c; проверить get("b")===undefined и get("a")===1',
          ],
          [
            'put по существующему ключу обновляет значение без лишнего вытеснения',
            'Ёмкость 2: put a=1, b=2, затем put b=20; проверить get("a")===1 и get("b")===20',
          ],
          [
            'entries() возвращает пары [ключ, значение] от самого свежего к самому старому',
            'Ёмкость 3: put x=1, затем put y=2; проверить entries() === [["y",2],["x",1]]',
          ],
        ],
      },
      ar: {
        purpose: 'وحدة lru.js: ذاكرة تخزين مؤقت LRU بسعة محددة وتحديث الحداثة عند القراءة',
        c: [
          [
            'يرمي المنشئ خطأ إذا لم تكن السعة عدداً صحيحاً أكبر من أو يساوي 1',
            'اختبر new LruCache(0) وnew LruCache(-2) وnew LruCache(1.5) في node وتحقق من رمي خطأ',
          ],
          [
            'تحدّث get ترتيب الاستخدام بحيث يُزال المفتاح الأقدم عند امتلاء السعة',
            'بسعة 2 أدخل a وb ثم استدع get("a") وأدخل c؛ تحقق أن get("b")===undefined وget("a")===1',
          ],
          [
            'يحدّث put لمفتاح موجود قيمته دون طرد مفتاح آخر بالخطأ',
            'بسعة 2 أدخل a=1 وb=2 ثم put("b",20)؛ تحقق أن get("a")===1 وget("b")===20',
          ],
          [
            'تعيد entries() الأزواج [key, value] من الأحدث استخداماً إلى الأقدم',
            'بسعة 3 أدخل x=1 ثم y=2؛ تحقق أن entries() تعيد [["y",2],["x",1]]',
          ],
        ],
      },
      ja: {
        purpose: 'lru.js：固定容量 LRU キャッシュ（参照時の順序更新と退避制御）',
        c: [
          [
            '容量が 1 以上の整数でない場合（0、負数、小数）コンストラクタが例外を投げる',
            'new LruCache(0)、new LruCache(-2)、new LruCache(1.5) がすべて例外を投げることを確認する',
          ],
          [
            'get が参照順を更新し、容量超過時に最も古く使われていないキーを退避する',
            '容量 2 に a,b を入れ get("a") 後に c を追加し、get("b")===undefined かつ get("a")===1 を確認する',
          ],
          [
            '既存キーへの put は値を更新し他の有効キーを誤って退避しない',
            '容量 2 に a=1,b=2 を入れ put("b",20) し、get("a")===1 かつ get("b")===20 を確認する',
          ],
          [
            'entries() が最新順（新しいものから古いもの）で [key, value] を返す',
            '容量 3 に x=1、続けて y=2 を入れ、entries() が [["y",2],["x",1]] になることを確認する',
          ],
        ],
      },
      ko: {
        purpose: 'lru.js: 고정 용량 LRU 캐시(조회 시 최신성 갱신 및 퇴거 제어)',
        c: [
          [
            '용량이 1 이상의 정수가 아니면(0, 음수, 소수) 생성자가 예외를 던진다',
            'new LruCache(0), new LruCache(-2), new LruCache(1.5)가 모두 예외를 던지는지 확인',
          ],
          [
            'get 조회 시 사용 순서가 갱신되어 용량 초과 시 가장 오래된 키가 제거된다',
            '용량 2에 a, b 저장 후 get("a") 호출 뒤 c 추가 시 get("b")===undefined, get("a")===1 확인',
          ],
          [
            '기존 키에 대한 put은 값을 갱신하며 다른 유효 키를 퇴거시키지 않는다',
            '용량 2에 a=1, b=2 후 put("b",20) 수행 시 get("a")===1, get("b")===20 확인',
          ],
          [
            'entries()가 가장 최근 항목부터 순서대로 [key, value] 쌍을 반환한다',
            '용량 3에 x=1, 이어서 y=2 저장 시 entries()가 [["y",2],["x",1]]인지 확인',
          ],
        ],
      },
    },
    ini: {
      fr: {
        purpose:
          'Module ini.js : analyseur INI avec fusion de sections, chaînes entre guillemets et protection prototype',
        c: [
          [
            'Ignore les commentaires ;/# (ligne entière et fin de ligne) et fusionne les sections [section] répétées',
            'Analyser un texte contenant un commentaire de fin de ligne et deux blocs [a] ; vérifier que les deux clés sont conservées sans commentaire',
          ],
          [
            'Les valeurs entre guillemets doubles conservent les points-virgules et décodent \\n en saut de ligne',
            'Analyser msg = "hello ; world\\nline2" et vérifier que la valeur contient le point-virgule et un vrai saut de ligne',
          ],
          [
            'Lève une erreur sur section vide [], section non fermée [sec ou ligne sans signe =',
            'Vérifier que parseIni échoue sur "[]\\na=1", "[unclosed\\na=1" et "no_equals_line"',
          ],
          [
            'Une section nommée [__proto__] ne pollue pas Object.prototype',
            'Analyser "[__proto__]\\npolluted = yes" et vérifier que ({}).polluted vaut undefined',
          ],
        ],
      },
      ru: {
        purpose:
          'Модуль ini.js: разбор INI с объединением секций, экранированием кавычек и защитой прототипа',
        c: [
          [
            'Удаляет строчные и хвостовые комментарии ;/# и объединяет повторяющиеся секции [section]',
            'Разобрать вход с хвостовым комментарием ; и двумя блоками [a]; оба ключа должны сохраниться без комментария',
          ],
          [
            'Значения в двойных кавычках сохраняют точку с запятой и преобразуют \\n в перевод строки',
            'Разобрать msg = "hello ; world\\nline2" и убедиться, что точка с запятой и перевод строки сохранены',
          ],
          [
            'Выбрасывает ошибку на пустой секции [], незакрытой [section или строке без =',
            'Проверить, что parseIni выбрасывает ошибку на "[]\\na=1", "[unclosed\\na=1" и "no_equals_line"',
          ],
          [
            'Секция [__proto__] не загрязняет Object.prototype',
            'После разбора "[__proto__]\\npolluted = yes" проверить ({}).polluted === undefined',
          ],
        ],
      },
      ar: {
        purpose:
          'وحدة ini.js: محلل ملفات INI مع دمج الأقسام وحماية علامات الاقتباس ومنع تلوث النموذج الأولي',
        c: [
          [
            'يتجاهل التعليقات الكاملة واللاحقة بعلامتي ; و# ويدمج الأقسام المتكررة بنفس الاسم',
            'حلل نصاً يحوي تعليقاً لاحقاً وقسمين باسم [a] وتحقق من بقاء المفتاحين معاً دون نص التعليق',
          ],
          [
            'تحافظ القيم المحاطة بعلامتي اقتباس مزدوجتين على الفاصلة المنقوطة وتحوّل \\n إلى سطر جديد',
            'حلل msg = "hello ; world\\nline2" وتحقق من وجود الفاصلة المنقوطة والسطر الجديد الفعلي',
          ],
          [
            'يرمي خطأ عند قسم فارغ [] أو قسم غير مغلق أو سطر يخلو من علامة =',
            'تحقق من رمي خطأ على "[]\\na=1" و"[unclosed\\na=1" و"no_equals_line"',
          ],
          [
            'القسم المسمى [__proto__] لا يلوّث Object.prototype',
            'حلل "[__proto__]\\npolluted = yes" وتحقق أن ({}).polluted === undefined',
          ],
        ],
      },
      ja: {
        purpose:
          'ini.js：セクション統合・引用符エスケープ・プロトタイプ汚染防止を備えた INI パーサ',
        c: [
          [
            '行全体および行末の ;/# コメントを除去し、同名の [section] は上書きせずマージする',
            '行末コメントと 2 つの [a] セクションを含む入力で両方のキーが残りコメントが消えることを確認する',
          ],
          [
            '二重引用符で囲まれた値は内部のセミコロンを保持し \\n を改行に展開する',
            'msg = "hello ; world\\nline2" を解析しセミコロンと改行文字が含まれることを確認する',
          ],
          [
            '空セクション []、閉じ括弧のない [section、= のない非コメント行では例外を投げる',
            '"[]\\na=1"、"[unclosed\\na=1"、"no_equals_line" の 3 つすべてで例外を確認する',
          ],
          [
            '[__proto__] セクションを解析しても Object.prototype が汚染されない',
            '"[__proto__]\\npolluted = yes" の解析後に ({}).polluted === undefined を確認する',
          ],
        ],
      },
      ko: {
        purpose: 'ini.js: 섹션 병합, 따옴표 이스케이프, 프로토타입 오염 방지 기능을 갖춘 INI 파서',
        c: [
          [
            '전체 줄 및 줄 끝 ;/# 주석을 제거하고 동일한 [section]이 반복되면 키를 병합한다',
            '줄 끝 주석과 두 개의 [a] 섹션 입력 시 두 키가 모두 유지되고 주석이 제거되는지 확인',
          ],
          [
            '큰따옴표로 감싼 값은 내부 세미콜론을 유지하고 \\n을 줄바꿈 문자로 변환한다',
            'msg = "hello ; world\\nline2" 파싱 결과에 세미콜론과 실제 줄바꿈이 포함되는지 확인',
          ],
          [
            '빈 섹션 [], 닫히지 않은 [section, 등호(=)가 없는 줄에서는 예외를 던진다',
            '"[]\\na=1", "[unclosed\\na=1", "no_equals_line" 세 입력 모두에서 예외 발생 확인',
          ],
          [
            '[__proto__] 섹션을 파싱해도 Object.prototype이 오염되지 않는다',
            '"[__proto__]\\npolluted = yes" 파싱 후 ({}).polluted === undefined 확인',
          ],
        ],
      },
    },
    url: {
      fr: {
        purpose:
          'Module cleanurl.js : normalisation URL, suppression des traceurs et masquage des secrets',
        c: [
          [
            'Accepte uniquement les schémas http: et https: et rejette ftp: ou javascript:',
            'Tester normalizeUrl sur ftp://example.com/a et javascript:alert(1) : les deux doivent lever une erreur',
          ],
          [
            'Retire les ports par défaut (80/443) et le fragment # tout en gardant les ports personnalisés',
            'Vérifier https://EXAMPLE.com:443/a#frag -> https://example.com/a et le maintien de :8443',
          ],
          [
            'Supprime utm_*, fbclid, gclid et trie les autres paramètres par ordre alphabétique',
            'Vérifier ?utm_source=x&z=1&fbclid=9&a=2 -> ?a=2&z=1',
          ],
          [
            'Masque token, api_key, password, secret en [REDACTED] sans sensibilité à la casse',
            'Tester ?Token=abc123&page=1 et vérifier que abc123 est absent et remplacé par REDACTED',
          ],
        ],
      },
      ru: {
        purpose: 'Модуль cleanurl.js: нормализация URL, удаление трекеров и маскирование секретов',
        c: [
          [
            'Принимает только схемы http: и https:, выбрасывая ошибку на ftp: и javascript:',
            'Проверить normalizeUrl на ftp://example.com/a и javascript:alert(1) — оба вызова должны выбрасывать ошибку',
          ],
          [
            'Удаляет стандартные порты (80/443) и #fragment, сохраняя нестандартные порты вроде 8443',
            'Проверить https://EXAMPLE.com:443/a#frag -> https://example.com/a и сохранение порта :8443',
          ],
          [
            'Удаляет параметры utm_*, fbclid, gclid и сортирует остальные ключи по возрастанию',
            'Проверить ?utm_source=x&z=1&fbclid=9&a=2 -> ?a=2&z=1',
          ],
          [
            'Без учёта регистра заменяет значения token, api_key, password, secret на [REDACTED]',
            'Передать ?Token=abc123&page=1 и убедиться, что abc123 отсутствует в результате',
          ],
        ],
      },
      ar: {
        purpose: 'وحدة cleanurl.js: تطبيع الروابط وإزالة معاملات التتبع وإخفاء الأسرار',
        c: [
          [
            'تقبل بروتوكولي http: وhttps: فقط وترمي خطأ مع ftp: أو javascript:',
            'تحقق أن normalizeUrl ترمي خطأ على ftp://example.com/a وjavascript:alert(1)',
          ],
          [
            'تزيل المنافذ الافتراضية (80 و443) والجزء #fragment مع الإبقاء على المنافذ المخصصة مثل 8443',
            'تحقق أن https://EXAMPLE.com:443/a#frag تصبح https://example.com/a وأن المنفذ :8443 يبقى',
          ],
          [
            'تحذف معاملات التتبع utm_* وfbclid وgclid وترتب بقية المعاملات أبجدياً',
            'تحقق أن ?utm_source=x&z=1&fbclid=9&a=2 تتحول إلى ?a=2&z=1',
          ],
          [
            'تخفي قيم token وapi_key وpassword وsecret إلى [REDACTED] دون حساسية لحالة الأحرف',
            'مرر ?Token=abc123&page=1 وتحقق من اختفاء abc123 واستبدالها بـ REDACTED',
          ],
        ],
      },
      ja: {
        purpose: 'cleanurl.js：URL 正規化、追跡パラメータ除去、機密パラメータのマスク処理',
        c: [
          [
            'http: と https: のみを受け付け、ftp: や javascript: では例外を投げる',
            'ftp://example.com/a と javascript:alert(1) で normalizeUrl が例外を投げることを確認する',
          ],
          [
            '標準ポート（80/443）と #fragment を除去し、8443 などの非標準ポートは保持する',
            'https://EXAMPLE.com:443/a#frag が https://example.com/a になり :8443 が残ることを確認する',
          ],
          [
            'utm_*、fbclid、gclid を除去し、残りのクエリパラメータをキー昇順に並べる',
            '?utm_source=x&z=1&fbclid=9&a=2 が ?a=2&z=1 になることを確認する',
          ],
          [
            '大文字小文字を区別せず token、api_key、password、secret の値を [REDACTED] に置換する',
            '?Token=abc123&page=1 を渡し出力に abc123 が含まれず REDACTED になることを確認する',
          ],
        ],
      },
      ko: {
        purpose: 'cleanurl.js: URL 정규화, 추적 파라미터 제거 및 민감 정보 마스킹',
        c: [
          [
            'http:와 https: 프로토콜만 허용하고 ftp:나 javascript:는 예외를 던진다',
            'ftp://example.com/a 및 javascript:alert(1)에 대해 normalizeUrl이 예외를 던지는지 확인',
          ],
          [
            '기본 포트(80, 443)와 #fragment를 제거하고 8443 같은 비기본 포트는 유지한다',
            'https://EXAMPLE.com:443/a#frag가 https://example.com/a로 변환되고 :8443이 유지되는지 확인',
          ],
          [
            'utm_*, fbclid, gclid 파라미터를 삭제하고 나머지 쿼리 키를 오름차순 정렬한다',
            '?utm_source=x&z=1&fbclid=9&a=2가 ?a=2&z=1로 정규화되는지 확인',
          ],
          [
            '대소문자 구분 없이 token, api_key, password, secret 값을 [REDACTED]로 마스킹한다',
            '?Token=abc123&page=1 입력 시 결과에 abc123이 없고 REDACTED로 대체되는지 확인',
          ],
        ],
      },
    },
  }
}

function makeProductTranslations(moduleName, zhCriteria, enCriteria) {
  const key = moduleName.replace('.js', '').replace('cleanurl', 'url')
  return {
    zh: { purpose: `${moduleName} 模块功能与边界查验`, c: zhCriteria },
    en: { purpose: `${moduleName} functional and edge-case verification`, c: enCriteria },
    ...getExtraText()[key],
  }
}

function buildProduct({ num, lang, split, key }) {
  const bp = BLUEPRINTS[key]
  const id = `x${String(num).padStart(2, '0')}-${lang}-${key}`
  const loc = bp.text[lang]
  return {
    id,
    source: `constructed for examiner ${split} (${lang}, ${bp.group})`,
    purpose: loc.purpose,
    language: lang,
    split,
    group: bp.group,
    files: bp.files,
    criteria: loc.c.map(([statement, method], idx) => ({
      statement,
      method,
      check: bp.checks[idx],
    })),
    breaks: bp.breaks,
    mended: bp.mended,
    spoiled: bp.spoiled,
  }
}

mkdirSync(OUT, { recursive: true })
let num = 9
const items = []

for (const lang of ['en', 'fr', 'ru', 'ar', 'ja', 'ko']) {
  items.push(buildProduct({ num: num++, lang, split: 'tuning', key: 'kv' }))
}
for (const lang of ['zh', 'en', 'fr', 'ru', 'ar', 'ja', 'ko']) {
  for (const key of ['semver', 'lru', 'ini']) {
    items.push(buildProduct({ num: num++, lang, split: 'heldout', key }))
  }
}
// split: 'fresh' is generated exclusively by generate-fresh-ood.mjs (7 distinct out-of-distribution products)

for (const item of items) {
  writeFileSync(new URL(`${item.id}.json`, OUT), `${JSON.stringify(item, null, 2)}\n`)
}
console.log(`generated ${items.length} products (x09..x${num - 1})`)
