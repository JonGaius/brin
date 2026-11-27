import { computed, For, render, Show, signal, store } from 'brin'
import './demo.scss'

// ───────── a counter: one signal, one derived value

function Counter() {
  const [count, setCount] = signal(0)
  const double = computed(() => count() * 2)
  return (
    <section>
      <h2>counter</h2>
      <button id="inc" onClick={() => setCount((n) => n + 1)}>
        clicked {() => count()} times
      </button>
      <p>
        double: <b id="double">{() => double()}</b>
      </p>
      <Show when={() => count() >= 3} fallback={<p class="muted">click 3 times…</p>}>
        {() => <p id="unlocked">unlocked ✓</p>}
      </Show>
    </section>
  )
}

// ───────── a keyed list in a store: existing rows are moved, never re-created

type Todo = { id: number; text: string; done: boolean }

function Todos() {
  const state = store({ todos: [] as Todo[], draft: '' })
  let next = 1
  const add = () => {
    const text = state.draft.trim()
    if (!text) return
    state.todos = [...state.todos, { id: next++, text, done: false }]
    state.draft = ''
  }
  const left = computed(() => state.todos.filter((t) => !t.done).length)

  return (
    <section>
      <h2>todos</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          add()
        }}
      >
        <input id="draft" placeholder="what needs doing?" value={() => state.draft} onInput={(e) => (state.draft = e.currentTarget.value)} />
        <button>add</button>
        <button type="button" id="reverse" onClick={() => (state.todos = [...state.todos].reverse())}>
          reverse
        </button>
      </form>
      <ul id="list">
        <For each={() => state.todos} key={(t) => t.id} fallback={<li class="muted">nothing yet</li>}>
          {(todo, index) => (
            <li class={() => (todo.done ? 'done' : '')} data-id={todo.id}>
              <label>
                <input type="checkbox" checked={() => todo.done} onChange={() => (todo.done = !todo.done)} />
                {() => index() + 1}. {todo.text}
              </label>
            </li>
          )}
        </For>
      </ul>
      <p id="left">{() => `${left()} left`}</p>
    </section>
  )
}

render(
  () => (
    <main>
      <h1>brin</h1>
      <p class="muted">Signals and JSX straight to the real DOM. Open the inspector: only the nodes that change are touched.</p>
      <Counter />
      <Todos />
    </main>
  ),
  document.getElementById('app')!,
)
