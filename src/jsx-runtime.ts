import { Fragment, h, type Child, type Component, type MaybeAccessor } from './dom.ts'

/**
 * JSX entry point. TypeScript and Vite compile `<div class="x">…</div>` into calls to `jsx`.
 * No library involved: a compiler option (`jsxImportSource: "brin"`) points to this file.
 */

export { Fragment }

/**
 * The compiler passes `key` separately (third argument), not in the props.
 * Put it back in the props: `For` needs it to reuse the elements of a list.
 */
export function jsx(type: string | Component<never>, props: Record<string, unknown> | null, key?: unknown): Child {
  return h(type, key === undefined ? props : { ...props, key })
}
export const jsxs = jsx
export const jsxDEV = jsx

type EventHandlers<T> = {
  [K in keyof HTMLElementEventMap as `on${Capitalize<K>}`]?: (event: HTMLElementEventMap[K] & { currentTarget: T }) => void
}

type ElementProps<T> = EventHandlers<T> & {
  class?: MaybeAccessor<string | readonly (string | false | null | undefined)[] | Record<string, unknown> | undefined>
  style?: MaybeAccessor<string | Record<string, string | number | null | undefined> | undefined>
  ref?: (element: T) => void
  children?: Child
  /** Any other HTML or ARIA attribute. A function makes the attribute dynamic. */
  [attribute: string]: unknown
}

// eslint-disable-next-line @typescript-eslint/no-namespace
export declare namespace JSX {
  type Element = Child
  type IntrinsicElements = { [K in keyof HTMLElementTagNameMap]: ElementProps<HTMLElementTagNameMap[K]> } & {
    [K in 'svg' | 'use' | 'path' | 'circle' | 'rect' | 'line' | 'polyline' | 'polygon' | 'g' | 'text' | 'title']: ElementProps<SVGElement>
  }
  interface ElementChildrenAttribute {
    children: unknown
  }
}
