import { computed, createRoot, effect, onCleanup, signal, untrack, type Accessor } from './reactive.ts'

/**
 * Rendering: creates real DOM elements and binds their dynamic parts to signals.
 * No virtual DOM: when a signal changes, only the node that depends on it is updated.
 *
 * Convention: a dynamic value is passed as a function.
 *   <span class={() => (active() ? 'on' : 'off')}>{() => count()}</span>
 */

export type Child = Node | string | number | boolean | null | undefined | (() => Child) | Child[]
export type MaybeAccessor<T> = T | Accessor<T>
export type Component<P = Record<string, unknown>> = (props: P) => Child

const SVG_NS = 'http://www.w3.org/2000/svg'
const SVG_TAGS = new Set(['svg', 'use', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'g', 'defs', 'symbol', 'ellipse', 'text', 'title'])
/** Attributes set through the DOM property (otherwise the displayed value would not follow). */
const AS_PROPERTY = new Set(['value', 'checked', 'disabled', 'selected', 'indeterminate', 'scrollTop', 'scrollLeft', 'hidden', 'readOnly', 'tabIndex'])

// --- Children -------------------------------------------------------------------------------------

/**
 * A dynamic region: two invisible markers between which the content is replaced on every
 * change. A region can contain other regions.
 */
function createRegion(fn: () => Child): Node[] {
  const start = document.createComment('')
  const end = document.createComment('')
  let initial: Node[] | null = null

  effect(() => {
    const value = fn()
    const parent = end.parentNode
    if (parent === null) {
      // First render: the region is not in the page yet.
      initial = toNodes(value)
      return
    }
    // Fast path: text replacing text.
    if ((typeof value === 'string' || typeof value === 'number') && start.nextSibling !== end && start.nextSibling?.nextSibling === end && start.nextSibling instanceof Text) {
      const text = String(value)
      if (start.nextSibling.data !== text) start.nextSibling.data = text
      return
    }
    const nodes = toNodes(value)
    while (start.nextSibling !== null && start.nextSibling !== end) start.nextSibling.remove()
    for (const node of nodes) parent.insertBefore(node, end)
  })

  const nodes = [start, ...(initial ?? []), end]
  initial = null
  return nodes
}

/** Turns any child into a list of DOM nodes. */
export function toNodes(child: Child, out: Node[] = []): Node[] {
  if (child === null || child === undefined || typeof child === 'boolean') return out
  if (typeof child === 'string' || typeof child === 'number') {
    out.push(document.createTextNode(String(child)))
  } else if (typeof child === 'function') {
    out.push(...createRegion(child))
  } else if (Array.isArray(child)) {
    for (const item of child) toNodes(item, out)
  } else if (child instanceof DocumentFragment) {
    out.push(...child.childNodes)
  } else {
    out.push(child)
  }
  return out
}

// --- Properties -----------------------------------------------------------------------------------

type StyleValue = string | Record<string, string | number | null | undefined>

function setStyle(el: HTMLElement | SVGElement, value: StyleValue | null | undefined): void {
  if (value === null || value === undefined) {
    el.removeAttribute('style')
  } else if (typeof value === 'string') {
    el.setAttribute('style', value)
  } else {
    el.removeAttribute('style')
    for (const [name, v] of Object.entries(value)) {
      if (v === null || v === undefined) continue
      // CSS variables and hyphenated names go through setProperty.
      if (name.startsWith('--') || name.includes('-')) el.style.setProperty(name, String(v))
      else (el.style as unknown as Record<string, string>)[name] = String(v)
    }
  }
}

function setClass(el: Element, value: unknown): void {
  let text = ''
  if (typeof value === 'string') text = value
  else if (Array.isArray(value)) text = value.filter((v) => typeof v === 'string' && v.length > 0).join(' ')
  else if (typeof value === 'object' && value !== null) {
    text = Object.entries(value)
      .filter(([, on]) => Boolean(on))
      .map(([name]) => name)
      .join(' ')
  }
  if (text.length > 0) el.setAttribute('class', text)
  else el.removeAttribute('class')
}

function setAttribute(el: Element, name: string, value: unknown): void {
  if (name === 'class') return setClass(el, value)
  if (name === 'style') return setStyle(el as HTMLElement, value as StyleValue)
  if (AS_PROPERTY.has(name) && name in el) {
    ;(el as unknown as Record<string, unknown>)[name] = value ?? (name === 'value' ? '' : false)
    return
  }
  if (value === null || value === undefined || value === false) el.removeAttribute(name)
  else el.setAttribute(name, value === true ? '' : String(value))
}

function applyProps(el: Element, props: Record<string, unknown>): void {
  for (const [name, value] of Object.entries(props)) {
    if (name === 'children' || name === 'key') continue
    if (name === 'ref') {
      if (typeof value === 'function') (value as (el: Element) => void)(el)
      continue
    }
    if (name.length > 2 && name.startsWith('on') && name[2] === name[2]?.toUpperCase()) {
      if (typeof value === 'function') el.addEventListener(name.slice(2).toLowerCase(), value as EventListener)
      continue
    }
    if (typeof value === 'function') {
      effect(() => setAttribute(el, name, (value as () => unknown)()))
    } else {
      setAttribute(el, name, value)
    }
  }
}

// --- Creation -------------------------------------------------------------------------------------

/** Creates an element or calls a component. This is what JSX compiles to. */
export function h(type: string | Component<never>, props: Record<string, unknown> | null, ...children: Child[]): Child {
  const allProps: Record<string, unknown> = props ?? {}
  if (children.length > 0) allProps.children = children.length === 1 ? children[0] : children

  if (typeof type === 'function') {
    // A component runs only once: the signals it reads do not subscribe the caller.
    return untrack(() => (type as Component)(allProps))
  }

  const el = SVG_TAGS.has(type) ? document.createElementNS(SVG_NS, type) : document.createElement(type)
  applyProps(el, allProps)
  const nodes = toNodes(allProps.children as Child)
  if (nodes.length > 0) el.append(...nodes)
  return el
}

/** Groups several children without a wrapping element. */
export function Fragment(props: { children?: Child }): Child {
  return props.children
}

/** Renders a view into a container. Returns a function that removes it and stops its effects. */
export function render(view: () => Child, container: Element): () => void {
  return createRoot((dispose) => {
    const nodes = toNodes(view())
    container.append(...nodes)
    return () => {
      dispose()
      for (const node of nodes) if (node.parentNode === container) container.removeChild(node)
    }
  })
}

// --- Conditional rendering ------------------------------------------------------------------------

export interface ShowProps {
  /** Condition (a signal or a function). */
  when: Accessor<unknown>
  /** Shown when the condition is false. */
  fallback?: Child | (() => Child)
  /** Content, preferably as a function so it is only created when shown. */
  children?: Child | (() => Child)
}

/** Shows its content only when `when` is true. The content is re-created on every toggle. */
export function Show(props: ShowProps): Child {
  const visible = computed(() => Boolean(props.when()))
  return () => {
    const branch = visible() ? props.children : props.fallback
    // Read the branch without subscribing: only the true/false switch must re-create it.
    return untrack(() => (typeof branch === 'function' ? branch() : branch))
  }
}

// --- Lists ----------------------------------------------------------------------------------------

export interface ForProps<T> {
  each: Accessor<readonly T[]>
  /** Stable identity of an item. Defaults to the item itself. */
  key?: (item: T) => unknown
  /** Renders one item. Must return a single DOM element. `index` is a signal. */
  children: (item: T, index: Accessor<number>) => Child
  fallback?: Child | (() => Child)
}

interface ForEntry {
  nodes: Node[]
  dispose: () => void
  setIndex: (index: number) => void
}

/**
 * Keyed list: when the list changes, existing items are kept and simply moved;
 * only new ones are created and removed ones destroyed.
 */
export function For<T>(props: ForProps<T>): Child {
  const start = document.createComment('')
  const end = document.createComment('')
  let entries = new Map<unknown, ForEntry>()
  let fallbackNodes: Node[] = []
  let fallbackDispose: (() => void) | null = null
  let initial: Node[] | null = []
  const keyOf = props.key ?? ((item: T) => item)

  const clearFallback = (): void => {
    fallbackDispose?.()
    fallbackDispose = null
    for (const node of fallbackNodes) (node as ChildNode).remove()
    fallbackNodes = []
  }

  effect(() => {
    const items = props.each()
    untrack(() => {
      const next = new Map<unknown, ForEntry>()
      const ordered: ForEntry[] = []
      items.forEach((item, index) => {
        const key = keyOf(item)
        if (next.has(key)) throw new Error(`For: duplicate key (${String(key)}).`)
        let entry = entries.get(key)
        if (entry) {
          entry.setIndex(index)
        } else {
          entry = createRoot((dispose) => {
            const [indexOf, setIndex] = signal(index)
            return { nodes: toNodes(props.children(item, indexOf)), dispose, setIndex }
          })
        }
        next.set(key, entry)
        ordered.push(entry)
      })

      for (const [key, entry] of entries) {
        if (next.has(key)) continue
        entry.dispose()
        for (const node of entry.nodes) (node as ChildNode).remove()
      }
      entries = next

      if (ordered.length === 0 && props.fallback !== undefined && fallbackNodes.length === 0) {
        fallbackDispose = createRoot((dispose) => {
          const fallback = props.fallback
          fallbackNodes = toNodes(typeof fallback === 'function' ? fallback() : fallback)
          return dispose
        })
      } else if (ordered.length > 0) {
        clearFallback()
      }

      const parent = end.parentNode
      if (parent === null) {
        initial = [...ordered.flatMap((entry) => entry.nodes), ...fallbackNodes]
        return
      }
      // Reorder from the end to the start: a node already in place is not touched.
      let cursor: Node = end
      for (const node of fallbackNodes) if (node.parentNode !== parent) parent.insertBefore(node, end)
      if (fallbackNodes.length > 0) cursor = fallbackNodes[0] as Node
      for (let i = ordered.length - 1; i >= 0; i--) {
        const nodes = (ordered[i] as ForEntry).nodes
        for (let j = nodes.length - 1; j >= 0; j--) {
          const node = nodes[j] as Node
          if (node.nextSibling !== cursor || node.parentNode !== parent) parent.insertBefore(node, cursor)
          cursor = node
        }
      }
    })
  })

  onCleanup(() => {
    for (const entry of entries.values()) entry.dispose()
    fallbackDispose?.()
  })

  const nodes = [start, ...(initial ?? []), end]
  initial = null
  return nodes
}

// --- Portal ---------------------------------------------------------------------------------------

/** Renders its content elsewhere in the page (end of `body` by default): dialogs, menus, tooltips. */
export function Portal(props: { mount?: Element; children?: Child }): Child {
  const mount = props.mount ?? document.body
  const nodes = toNodes(props.children)
  mount.append(...nodes)
  onCleanup(() => {
    for (const node of nodes) (node as ChildNode).remove()
  })
  return null
}
