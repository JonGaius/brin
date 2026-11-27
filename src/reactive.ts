/**
 * brin — the reactive core: signals, derived values, effects.
 *
 *   const [count, setCount] = signal(0)
 *   const double = computed(() => count() * 2)
 *   effect(() => console.log(double()))   // runs again when `count` changes
 *
 * Dependencies are tracked automatically: reading a signal inside an effect subscribes to it.
 * No DOM here: this module runs and is tested in plain Node.
 */

// --- Ownership ------------------------------------------------------------------------------------

/** An owner holds child effects and cleanup functions, destroyed along with it. */
interface Owner {
  parent: Owner | null
  children: Set<Owner> | null
  cleanups: (() => void)[] | null
  context: Map<symbol, unknown> | null
  disposed: boolean
}

interface Source {
  observers: Set<Observer>
  /** Goes up on every real change of value. */
  version: number
  /** Derived value: brings it up to date if needed, before its version is compared. */
  refresh?(): void
}

interface Observer extends Owner {
  /** Dependencies, with the version seen at the last run. */
  sources: Map<Source, number>
  /** Called when a dependency may have changed. */
  notify(): void
}

let currentObserver: Observer | null = null
let currentOwner: Owner | null = null
let batchDepth = 0
let flushing = false
const pendingEffects: EffectNode[] = []

let errorHandler: (error: unknown) => void = (error) => {
  console.error(error)
}

/** Replaces how errors thrown inside effects are handled (default: `console.error`). */
export function setErrorHandler(handler: (error: unknown) => void): void {
  errorHandler = handler
}

/** Base fields of an owner, attached to the current owner. */
function ownerFields(): Owner {
  return { parent: currentOwner, children: null, cleanups: null, context: null, disposed: false }
}

/** Registers an owner with its parent, which will destroy it along with itself. */
function register<T extends Owner>(node: T): T {
  if (node.parent) (node.parent.children ??= new Set()).add(node)
  return node
}

/** Destroys the children of an owner and runs its cleanups, without destroying the owner itself. */
function cleanOwner(owner: Owner): void {
  if (owner.children) {
    const children = [...owner.children]
    owner.children = null
    for (const child of children) disposeOwner(child, false)
  }
  if (owner.cleanups) {
    const cleanups = owner.cleanups
    owner.cleanups = null
    for (let i = cleanups.length - 1; i >= 0; i--) {
      try {
        ;(cleanups[i] as () => void)()
      } catch (error) {
        errorHandler(error)
      }
    }
  }
}

function disposeOwner(owner: Owner, detach: boolean): void {
  if (owner.disposed) return
  owner.disposed = true
  cleanOwner(owner)
  const observer = owner as Partial<Observer>
  if (observer.sources) {
    for (const source of observer.sources.keys()) source.observers.delete(observer as Observer)
    observer.sources.clear()
  }
  if (detach) owner.parent?.children?.delete(owner)
}

/**
 * Creates an independent owner. `dispose` destroys it, with every effect created inside.
 * Use it for a window, a tab, or each item of a list.
 */
export function createRoot<T>(fn: (dispose: () => void) => T): T {
  const previousOwner = currentOwner
  const previousObserver = currentObserver
  // The root keeps its parent to find context values, but is not registered with it:
  // it only goes away when `dispose` is called.
  const owner = ownerFields()
  currentOwner = owner
  currentObserver = null
  try {
    return fn(() => disposeOwner(owner, true))
  } finally {
    currentOwner = previousOwner
    currentObserver = previousObserver
  }
}

/** Registers a function called when the current owner is destroyed or re-run. */
export function onCleanup(fn: () => void): void {
  if (currentOwner) (currentOwner.cleanups ??= []).push(fn)
}

/** The current owner, to come back to it later with `runWithOwner` (events, promises). */
export function getOwner(): unknown {
  return currentOwner
}

export function runWithOwner<T>(owner: unknown, fn: () => T): T {
  const previousOwner = currentOwner
  const previousObserver = currentObserver
  currentOwner = owner as Owner | null
  currentObserver = null
  try {
    return fn()
  } finally {
    currentOwner = previousOwner
    currentObserver = previousObserver
  }
}

// --- Dependency tracking --------------------------------------------------------------------------

function track(source: Source): void {
  if (currentObserver === null || currentObserver.disposed) return
  source.observers.add(currentObserver)
  currentObserver.sources.set(source, source.version)
}

/**
 * Has a dependency really changed since the last run?
 * A derived value that was notified but produced the same result does not count.
 */
function hasChangedSource(observer: Observer): boolean {
  for (const [source, seen] of observer.sources) {
    source.refresh?.()
    if (source.version !== seen) return true
  }
  return false
}

function notifyObservers(source: Source): void {
  if (source.observers.size === 0) return
  for (const observer of [...source.observers]) observer.notify()
}

function clearSources(observer: Observer): void {
  for (const source of observer.sources.keys()) source.observers.delete(observer)
  observer.sources.clear()
}

/** Reads signals without subscribing to them. */
export function untrack<T>(fn: () => T): T {
  const previous = currentObserver
  currentObserver = null
  try {
    return fn()
  } finally {
    currentObserver = previous
  }
}

// --- Signals --------------------------------------------------------------------------------------

export type Accessor<T> = () => T
export type Setter<T> = (value: T | ((previous: T) => T)) => T

export interface SignalOptions<T> {
  /** Comparison deciding whether the value changed. `false` = always notify. */
  equals?: false | ((a: T, b: T) => boolean)
}

/** An observable value: a getter and a setter. */
export function signal<T>(initial: T, options: SignalOptions<T> = {}): [Accessor<T>, Setter<T>] {
  let value = initial
  const source: Source = { observers: new Set(), version: 0 }
  const equals = options.equals === undefined ? Object.is : options.equals

  const read: Accessor<T> = () => {
    track(source)
    return value
  }
  const write: Setter<T> = (next) => {
    const resolved = typeof next === 'function' ? (next as (previous: T) => T)(value) : next
    if (equals !== false && equals(value, resolved)) return value
    value = resolved
    source.version++
    notifyObservers(source)
    if (batchDepth === 0) flushEffects()
    return value
  }
  return [read, write]
}

// --- Derived values -------------------------------------------------------------------------------

/**
 * A value computed from other signals. Recomputed only when needed, when it is read.
 * If the result is the same as before, its readers are not re-run.
 */
export function computed<T>(fn: () => T, options: SignalOptions<T> = {}): Accessor<T> {
  const equals = options.equals === undefined ? Object.is : options.equals
  let value: T
  let stale = true
  let initialized = false
  let running = false

  const recompute = (): void => {
    if (running) throw new Error('Circular dependency in a computed value.')
    running = true
    cleanOwner(node)
    clearSources(node)
    const previousObserver = currentObserver
    const previousOwner = currentOwner
    currentObserver = node
    currentOwner = node
    try {
      const next = fn()
      if (!initialized || equals === false || !equals(value, next)) {
        value = next
        node.version++
      }
      initialized = true
    } finally {
      currentObserver = previousObserver
      currentOwner = previousOwner
      running = false
    }
  }

  const node: Observer & Source = {
    ...ownerFields(),
    sources: new Map(),
    observers: new Set(),
    version: 0,
    notify() {
      if (stale) return
      stale = true
      notifyObservers(node)
    },
    refresh() {
      if (node.disposed || !stale) return
      if (running) throw new Error('Circular dependency in a computed value.')
      // Recompute only if a dependency really changed.
      if (!initialized || hasChangedSource(node)) recompute()
      stale = false
    },
  }
  register(node)

  return () => {
    node.refresh?.()
    if (!node.disposed) track(node)
    return value
  }
}

// --- Effects --------------------------------------------------------------------------------------

interface EffectNode extends Observer {
  fn: () => void
  queued: boolean
}

function runEffect(node: EffectNode): void {
  if (node.disposed) return
  cleanOwner(node)
  clearSources(node)
  const previousObserver = currentObserver
  const previousOwner = currentOwner
  currentObserver = node
  currentOwner = node
  // Writes made during an effect are queued: no effect ever runs in the middle of another.
  batchDepth++
  try {
    node.fn()
  } catch (error) {
    errorHandler(error)
  } finally {
    batchDepth--
    currentObserver = previousObserver
    currentOwner = previousOwner
  }
}

function flushEffects(): void {
  if (flushing) return
  flushing = true
  try {
    let guard = 0
    while (pendingEffects.length > 0) {
      if (++guard > 100_000) {
        pendingEffects.length = 0
        throw new Error('Infinite loop: an effect keeps re-running itself.')
      }
      const node = pendingEffects.shift() as EffectNode
      node.queued = false
      // Notified, but nothing really changed (same derived value): do not re-run.
      if (!node.disposed && hasChangedSource(node)) runEffect(node)
    }
  } finally {
    flushing = false
  }
}

/**
 * Runs `fn` right away, then again whenever a signal read inside it changes.
 * Returns a function that stops the effect.
 */
export function effect(fn: () => void): () => void {
  const node: EffectNode = {
    ...ownerFields(),
    sources: new Map(),
    fn,
    queued: false,
    notify() {
      if (node.queued || node.disposed) return
      node.queued = true
      pendingEffects.push(node)
    },
  }
  register(node)
  runEffect(node)
  if (batchDepth === 0) flushEffects()
  return () => disposeOwner(node, true)
}

/** Groups several changes: effects re-run only once, at the end. */
export function batch<T>(fn: () => T): T {
  batchDepth++
  try {
    return fn()
  } finally {
    batchDepth--
    if (batchDepth === 0) flushEffects()
  }
}

/** Runs `fn` once, after the current render, without subscribing. */
export function onMount(fn: () => void): void {
  const owner = currentOwner
  let cancelled = false
  onCleanup(() => {
    cancelled = true
  })
  queueMicrotask(() => {
    if (cancelled) return
    runWithOwner(owner, () => {
      try {
        fn()
      } catch (error) {
        errorHandler(error)
      }
    })
  })
}

// --- Context --------------------------------------------------------------------------------------

export interface Context<T> {
  readonly id: symbol
  readonly defaultValue: T
}

/** A value passed down to every component created inside an owner, without threading it by hand. */
export function createContext<T>(defaultValue: T): Context<T> {
  return { id: Symbol('context'), defaultValue }
}

/** Sets the context value for the current owner and its descendants. */
export function provideContext<T>(context: Context<T>, value: T): void {
  if (!currentOwner) throw new Error('provideContext must be called inside an owner (createRoot, a component).')
  ;(currentOwner.context ??= new Map()).set(context.id, value)
}

export function useContext<T>(context: Context<T>): T {
  for (let owner = currentOwner; owner; owner = owner.parent) {
    if (owner.context?.has(context.id)) return owner.context.get(context.id) as T
  }
  return context.defaultValue
}

// --- Store (reactive objects) ---------------------------------------------------------------------

const RAW = Symbol('raw')
const proxies = new WeakMap<object, object>()

function isWrappable(value: unknown): value is Record<PropertyKey, unknown> {
  if (typeof value !== 'object' || value === null) return false
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null || Array.isArray(value)
}

/**
 * Makes an object (or an array) reactive property by property, deeply.
 * Read and write it like a plain object: `state.user.name = 'Jon'`.
 */
export function store<T extends object>(initial: T): T {
  if (!isWrappable(initial)) throw new Error('store() expects a plain object or an array.')
  return wrap(initial) as T
}

/** Returns the original, non-reactive object (to send it elsewhere, for example). */
export function unwrap<T>(value: T): T {
  return (isWrappable(value) && (value as Record<PropertyKey, unknown>)[RAW] ? (value as Record<PropertyKey, unknown>)[RAW] : value) as T
}

const KEYS = Symbol('keys')

function wrap(target: Record<PropertyKey, unknown>): object {
  const existing = proxies.get(target)
  if (existing) return existing

  const sources = new Map<PropertyKey, Source>()
  const sourceFor = (key: PropertyKey): Source => {
    let source = sources.get(key)
    if (!source) sources.set(key, (source = { observers: new Set(), version: 0 }))
    return source
  }
  const changed = (key: PropertyKey): void => {
    const source = sources.get(key)
    if (!source) return
    source.version++
    notifyObservers(source)
  }

  const proxy = new Proxy(target, {
    get(obj, key, receiver) {
      if (key === RAW) return obj
      const value: unknown = Reflect.get(obj, key, receiver)
      if (typeof key === 'symbol' || typeof value === 'function') return value
      track(sourceFor(key))
      return isWrappable(value) ? wrap(value) : value
    },
    has(obj, key) {
      track(sourceFor(key))
      return Reflect.has(obj, key)
    },
    ownKeys(obj) {
      track(sourceFor(KEYS))
      return Reflect.ownKeys(obj)
    },
    set(obj, key, raw: unknown) {
      const value = unwrap(raw)
      const had = Object.hasOwn(obj, key)
      const previous = obj[key]
      const previousLength = Array.isArray(obj) ? obj.length : 0
      obj[key] = value
      batch(() => {
        if (!had) changed(KEYS)
        if (!had || !Object.is(previous, value)) changed(key)
        if (Array.isArray(obj) && obj.length !== previousLength) {
          changed('length')
          changed(KEYS)
        }
      })
      return true
    },
    deleteProperty(obj, key) {
      const had = Object.hasOwn(obj, key)
      delete obj[key]
      if (had) {
        batch(() => {
          changed(key)
          changed(KEYS)
        })
      }
      return true
    },
  })
  proxies.set(target, proxy)
  return proxy
}
