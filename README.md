# brin

**A tiny reactive UI framework: fine-grained signals and JSX, straight to the real DOM.**

No virtual DOM, no diffing, no dependencies — about 850 lines you can read in an afternoon. When a signal changes, only the text node or attribute that reads it is updated.

```tsx
import { signal, computed, render } from 'brin'

function Counter() {
  const [count, setCount] = signal(0)
  const double = computed(() => count() * 2)
  return (
    <button onClick={() => setCount((n) => n + 1)}>
      {() => count()} × 2 = {() => double()}
    </button>
  )
}

render(() => <Counter />, document.body)
```

*Brin* is French for *a strand* — a thin thread of reactivity.

<p align="center"><img src="docs/demo.png" width="480" alt="The demo: a counter with a derived value and a conditional block, and a keyed to-do list stored in a reactive store"></p>

## Why it exists

`brin` is the UI layer of a 100 000-line desktop app (notes, whiteboards, spreadsheets, a code editor) written **without any runtime library**. It had to be small, predictable and fast on modest machines — so it was written from scratch, tested with `node:test`, and is now extracted as is.

## The one rule

**A dynamic value is a function.** Static values are plain values.

```tsx
<span class="badge">{name}</span>                          // static: rendered once
<span class={() => (active() ? 'on' : 'off')}>{() => count()}</span>  // dynamic: updates in place
```

Components run **once**. There are no re-renders, no hooks rules, no dependency arrays.

## API

**Reactivity** (no DOM — works in Node, workers, tests)

| | |
|---|---|
| `signal(value)` | `[get, set]` — `set(v)` or `set(prev => next)`; optional custom `equals` |
| `computed(fn)` | lazy, cached derived value; readers don't re-run if the result is unchanged |
| `effect(fn)` | runs now and whenever a signal it read changes; returns `stop()` |
| `batch(fn)` | several writes, one re-run |
| `untrack(fn)` | read without subscribing |
| `store(obj)` | a deep reactive object or array: `state.user.name = 'Jon'` |
| `createRoot`, `onCleanup`, `onMount`, `getOwner`, `runWithOwner` | ownership and lifecycle |
| `createContext`, `provideContext`, `useContext` | values passed down without props |

**Rendering**

| | |
|---|---|
| `render(view, container)` | mounts; returns `dispose()` |
| `<Show when fallback>` | conditional block, re-created only when the condition flips |
| `<For each key>` | keyed list: existing rows are **moved**, never re-created; `index` is a signal |
| `<Portal mount>` | render elsewhere (dialogs, menus, tooltips) |
| `class` | string, array or `{ name: condition }` |
| `style` | string or object, CSS variables included (`{ '--accent': color }`) |
| `ref`, `on*` | element reference, event listeners |

Guarantees covered by the tests: no glitches through chains and diamonds of computed values, nested effects cleaned up when their parent re-runs, errors in one effect never stop the others, infinite loops detected instead of freezing the page.

## Setup

```bash
pnpm add brin
```

```jsonc
// tsconfig.json
{ "compilerOptions": { "jsx": "react-jsx", "jsxImportSource": "brin" } }
```

That is all Vite, esbuild or TypeScript need: `brin/jsx-runtime` does the rest.

## Development

```bash
pnpm install
pnpm test       # the reactive core, in plain Node
pnpm dev        # the demo
pnpm build
```

## Roadmap

- [ ] DOM tests (a counter, a keyed list, `Show`, `Portal`) in a headless browser
- [ ] `Switch` / `Match`, `ErrorBoundary`, `Suspense`-like resource helper
- [ ] server-side rendering to a string

## License

[MIT](LICENSE) © 2026 Jonathan Gaius Kambire
