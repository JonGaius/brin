import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  batch,
  computed,
  createContext,
  createRoot,
  effect,
  getOwner,
  onCleanup,
  onMount,
  provideContext,
  runWithOwner,
  setErrorHandler,
  signal,
  store,
  untrack,
  unwrap,
  useContext,
} from '../src/reactive.ts'

test('signal: read, write, updater function', () => {
  const [count, setCount] = signal(1)
  assert.equal(count(), 1)
  assert.equal(setCount(5), 5)
  assert.equal(setCount((n) => n + 1), 6)
  assert.equal(count(), 6)
})

test('effect: re-runs when a signal it read changes, not when the value is the same', () => {
  const [count, setCount] = signal(0)
  const seen: number[] = []
  effect(() => seen.push(count()))
  setCount(1)
  setCount(1)
  setCount(2)
  assert.deepEqual(seen, [0, 1, 2])
})

test('effect: `equals: false` always notifies, a custom comparison is respected', () => {
  const [always, setAlways] = signal(1, { equals: false })
  const [point, setPoint] = signal({ x: 1 }, { equals: (a, b) => a.x === b.x })
  let a = 0
  let b = 0
  effect(() => (always(), a++))
  effect(() => (point(), b++))
  setAlways(1)
  setPoint({ x: 1 })
  setPoint({ x: 2 })
  assert.equal(a, 2)
  assert.equal(b, 2)
})

test('effect: dependencies are re-tracked on every run', () => {
  const [useA, setUseA] = signal(true)
  const [a, setA] = signal('a')
  const [b, setB] = signal('b')
  const seen: string[] = []
  effect(() => seen.push(useA() ? a() : b()))
  setB('b2') // b is not read: no re-run
  setUseA(false)
  setA('a2') // a is no longer read: no re-run
  setB('b3')
  assert.deepEqual(seen, ['a', 'b2', 'b3'])
})

test('effect: stopping and cleanups', () => {
  const [count, setCount] = signal(0)
  const log: string[] = []
  const stop = effect(() => {
    const n = count()
    log.push(`run ${n}`)
    onCleanup(() => log.push(`clean ${n}`))
  })
  setCount(1)
  stop()
  setCount(2)
  assert.deepEqual(log, ['run 0', 'clean 0', 'run 1', 'clean 1'])
})

test('batch: several changes, a single re-run', () => {
  const [first, setFirst] = signal('Jon')
  const [last, setLast] = signal('Gaius')
  const seen: string[] = []
  effect(() => seen.push(`${first()} ${last()}`))
  batch(() => {
    setFirst('Ada')
    setLast('Lovelace')
    batch(() => setLast('L.'))
    assert.equal(seen.length, 1, 'nothing re-runs during the batch')
  })
  assert.deepEqual(seen, ['Jon Gaius', 'Ada L.'])
})

test('untrack: reading without subscribing', () => {
  const [a, setA] = signal(1)
  const [b, setB] = signal(10)
  const seen: number[] = []
  effect(() => seen.push(a() + untrack(b)))
  setB(20)
  setA(2)
  assert.deepEqual(seen, [11, 22])
})

test('computed: lazy, cached, recomputed only when needed', () => {
  const [count, setCount] = signal(2)
  let runs = 0
  const double = computed(() => (runs++, count() * 2))
  assert.equal(runs, 0, 'no computation before the first read')
  assert.equal(double(), 4)
  assert.equal(double(), 4)
  assert.equal(runs, 1)
  setCount(3)
  assert.equal(runs, 1, 'pas de recalcul tant que personne ne lit')
  assert.equal(double(), 6)
  assert.equal(runs, 2)
})

test('computed: chains and diamonds without glitches', () => {
  const [n, setN] = signal(1)
  const plusOne = computed(() => n() + 1)
  const timesTwo = computed(() => n() * 2)
  const sum = computed(() => plusOne() + timesTwo())
  const seen: number[] = []
  effect(() => seen.push(sum()))
  setN(2)
  setN(10)
  assert.deepEqual(seen, [4, 7, 31], 'one re-run per change, always with consistent values')
})

test('computed: an unchanged result does not re-run its readers', () => {
  const [state, setState] = signal({ status: 'locked', attempts: 0 })
  const status = computed(() => state().status)
  const upper = computed(() => status().toUpperCase())
  let statusRuns = 0
  let upperRuns = 0
  const seen: string[] = []
  effect(() => (statusRuns++, void status()))
  effect(() => (upperRuns++, seen.push(upper())))
  setState({ status: 'locked', attempts: 1 })
  setState({ status: 'locked', attempts: 2 })
  assert.equal(statusRuns, 1, 'the status did not change: no effect re-ran')
  assert.equal(upperRuns, 1, 'even through a chain of computed values')
  setState({ status: 'unlocked', attempts: 0 })
  assert.deepEqual([statusRuns, upperRuns], [2, 2])
  assert.deepEqual(seen, ['LOCKED', 'UNLOCKED'])
})

test('computed: custom comparison', () => {
  const [list, setList] = signal([1, 2, 3])
  const range = computed(() => ({ min: Math.min(...list()), max: Math.max(...list()) }), { equals: (a, b) => a.min === b.min && a.max === b.max })
  let runs = 0
  effect(() => (runs++, void range()))
  setList([3, 1, 2])
  setList([1, 3])
  assert.equal(runs, 1)
  setList([0, 3])
  assert.equal(runs, 2)
})

test('computed: circular dependency detected', () => {
  const a: () => number = computed(() => b() + 1)
  const b: () => number = computed(() => a() + 1)
  assert.throws(() => a(), /Circular/)
})

test('nested effects: the child is destroyed when the parent re-runs', () => {
  const [outer, setOuter] = signal(0)
  const [inner, setInner] = signal(0)
  const log: string[] = []
  effect(() => {
    const o = outer()
    effect(() => log.push(`inner ${o}-${inner()}`))
  })
  setInner(1)
  setOuter(1)
  setInner(2)
  assert.deepEqual(log, ['inner 0-0', 'inner 0-1', 'inner 1-1', 'inner 1-2'], 'a single child effect alive at a time')
})

test('createRoot: `dispose` stops everything created inside', () => {
  const [count, setCount] = signal(0)
  const log: string[] = []
  const dispose = createRoot((d) => {
    effect(() => {
      log.push(`a${count()}`)
      effect(() => log.push(`b${count()}`))
    })
    onCleanup(() => log.push('root cleaned'))
    return d
  })
  setCount(1)
  dispose()
  dispose() // no effect the second time
  setCount(2)
  assert.deepEqual(log, ['a0', 'b0', 'a1', 'b1', 'root cleaned'])
})

test('createRoot: independent of the surrounding effect', () => {
  const [trigger, setTrigger] = signal(0)
  const [count, setCount] = signal(0)
  const seen: number[] = []
  let dispose = (): void => {}
  effect(() => {
    trigger()
    if (seen.length === 0) dispose = createRoot((d) => (effect(() => seen.push(count())), d))
  })
  setTrigger(1) // the parent effect re-runs: the root must survive
  setCount(5)
  assert.deepEqual(seen, [0, 5])
  dispose()
  setCount(6)
  assert.deepEqual(seen, [0, 5])
})

test('errors: a failing effect does not stop the others', () => {
  const errors: unknown[] = []
  setErrorHandler((e) => errors.push(e))
  try {
    const [count, setCount] = signal(0)
    const seen: number[] = []
    effect(() => {
      if (count() === 1) throw new Error('boom')
    })
    effect(() => seen.push(count()))
    setCount(1)
    setCount(2)
    assert.deepEqual(seen, [0, 1, 2])
    assert.equal(errors.length, 1)
  } finally {
    setErrorHandler((e) => console.error(e))
  }
})

test('infinite loop: detected instead of freezing the app', () => {
  const [count, setCount] = signal(0)
  assert.throws(() => {
    effect(() => {
      setCount(count() + 1)
    })
    setCount(-1)
  }, /Infinite loop/)
})

test('context: passed down to child owners, default value otherwise', () => {
  const Theme = createContext('clair')
  createRoot(() => {
    assert.equal(useContext(Theme), 'clair')
    provideContext(Theme, 'sombre')
    effect(() => {
      assert.equal(useContext(Theme), 'sombre')
      createRoot(() => {
        provideContext(Theme, 'contraste')
        assert.equal(useContext(Theme), 'contraste')
      })
      assert.equal(useContext(Theme), 'sombre')
    })
  })
  assert.equal(useContext(Theme), 'clair')
})

test('runWithOwner and onMount: return to the original owner', async () => {
  const log: string[] = []
  const Ctx = createContext('default')
  let owner: unknown
  const dispose = createRoot((d) => {
    provideContext(Ctx, 'provided')
    owner = getOwner()
    onMount(() => log.push(`mounted with ${useContext(Ctx)}`))
    return d
  })
  assert.equal(log.length, 0, 'onMount attend la fin du rendu')
  await Promise.resolve()
  assert.deepEqual(log, ['mounted with provided'])
  runWithOwner(owner, () => onCleanup(() => log.push('cleanup added afterwards')))
  dispose()
  assert.deepEqual(log, ['mounted with provided', 'cleanup added afterwards'])

  // A component destroyed before the render ends is never "mounted".
  createRoot((d) => (onMount(() => log.push('ne doit pas apparaître')), d))()
  await Promise.resolve()
  assert.equal(log.length, 2)
})

test('store: reactive property by property, deeply', () => {
  const state = store({ user: { name: 'Jon', age: 30 }, tags: ['a'] })
  const names: string[] = []
  const ages: number[] = []
  effect(() => names.push(state.user.name))
  effect(() => ages.push(state.user.age))
  state.user.name = 'Ada'
  state.user.name = 'Ada'
  state.user.age = 31
  assert.deepEqual(names, ['Jon', 'Ada'], 'changer l’âge ne relance pas l’effet du nom')
  assert.deepEqual(ages, [30, 31])
})

test('store: arrays, added and deleted properties', () => {
  const state = store<{ items: string[]; extra?: number }>({ items: ['a', 'b'] })
  const lengths: number[] = []
  const joined: string[] = []
  const keys: string[] = []
  effect(() => lengths.push(state.items.length))
  effect(() => joined.push(state.items.join(',')))
  effect(() => keys.push(Object.keys(state).join(',')))
  state.items.push('c')
  state.items[0] = 'z'
  state.items.splice(1, 1)
  state.extra = 1
  delete state.extra
  assert.deepEqual(lengths, [2, 3, 2])
  assert.equal(joined[joined.length - 1], 'z,c')
  assert.deepEqual(keys, ['items', 'items,extra', 'items'])
})

test('store: unwrap returns the original, a nested object is wrapped only once', () => {
  const raw = { nested: { n: 1 } }
  const state = store(raw)
  assert.equal(unwrap(state), raw)
  assert.equal(state.nested, state.nested)
  const other = store<{ ref?: { n: number } }>({})
  other.ref = state.nested
  assert.equal(unwrap(other).ref, raw.nested, 'an assigned proxy is stored in its original form')
  assert.throws(() => store(new Map() as unknown as object))
})
