# Nagi API

Every attribute, helper, event and option of Nagi, with the rules to know. For a first look, see [Getting Started](../README.md#getting-started).

## Contents

1. [Expressions](#expressions)
2. [Attributes](#attributes): [`n-scope`](#n-scope), [`n-let-<name>`](#n-let-name), [`n-bind-<property>`](#n-bind-property), [classes, styles and `data-*`](#classes-styles-and-data-), [`n-on-<event>`](#n-on-event), [`n-ref`](#n-ref), [`n-form`](#n-form), [`n-ignore`](#n-ignore)
3. [`data-*` attributes](#data--attributes)
4. [Helpers](#helpers)
5. [Requests](#requests)
6. [Responses](#responses)
7. [Events](#events)
8. [Changing the page from scripts](#changing-the-page-from-scripts)

## Expressions

The values of `n-let-*`, `n-bind-*` and `n-on-*` are plain JavaScript. In them:

- the names of the scope, and of the scopes around it, are variables;
- in `n-bind-*` and `n-on-*`, so are the element's own [`data-*`](#data--attributes), before the names of the scopes;
- `this` is the scope;
- `$el` is the element;
- in `n-on-*`, `e` is the event.

The value of `n-scope` is plain JavaScript too, but it runs before its scope exists: see [`n-scope`](#n-scope).

Rules that apply to all of them:

- HTML lowercases attribute names, so `n-let-isOpen` defines `isopen`.
- Declare the names you assign, in `n-scope` or `n-let-*`. Assigning an undeclared name makes a global variable.
- Changes are tracked when a name is assigned: write `items = [...items, x]`, not `items.push(x)`, and `user = { ...user, name }`, not `user.name = name`.
- An assignment takes effect at once: every binding that reads the name runs again before the next statement, so `open = true; $refs.input.focus()` works. A binding that reads two names runs after each of their assignments, so assign values that must agree as one object (`filter = { page: 1, q }`).
- A binding or `$watch` that keeps setting itself off without waiting is stopped after 100 runs in a row, with an error. Assign in a handler instead.

**Security.** Nagi runs the values as code with `new Function`:

- A Content-Security-Policy that limits `script-src` must allow `'unsafe-eval'`, or Nagi does not run.
- Never write user input into an `n-*` attribute on the server: it runs as code, which is an XSS hole. Put such values in the element's text, a `data-*` attribute, or a normal attribute, escaped as usual, and read them from there.

## Attributes

### `n-scope`

Makes a reactive scope from an object. Elements inside it can read and write its names, and bindings update when a name they read changes.

```html
<div n-scope="{ first: 'Ada', last: 'Lovelace', full() { return `${this.first} ${this.last}` } }">
  <p n-bind-textcontent="full()"></p>
</div>
```

- The value can be any expression that gives an object, such as `n-scope="makeCart($el)"`. Write methods with method syntax (`inc() { this.n++ }`), not arrow functions, and reach the scope through `this`.
- The scope is a copy of the object, getters and setters included. A method that changes the original object, as `inc() { state.n++ }` does, updates nothing; write `this.n++`.
- The value can read the element's [`data-*` constants](#data--attributes), the names of outer scopes and `$el`, but not the other helpers.
- `n-scope` with no value makes an empty scope. If the value throws or gives no object, Nagi logs an error and leaves the element and what is inside it alone.
- Scopes nest. Inner elements can use the names of outer scopes too, and assigning such a name changes it in the scope that has it.

### `n-let-<name>`

Adds one name to the scope from an expression, which can use the element's `data-*` constants, the names of `n-scope` and those of outer scopes. Elements inside the scope read and write the name as any other.

```html
<div n-scope n-let-open="false" n-let-toggle="() => open = !open">
  <button n-on-click="toggle()">Menu</button>
  <nav n-bind-hidden="!open">…</nav>
</div>
```

- Write it on the element of `n-scope`; elsewhere Nagi logs an error and ignores it.
- A name that `data-*` or `n-scope` already gives the scope logs an error, and the scope keeps the first.

### `n-bind-<property>`

Sets a property of the element to an expression, and keeps it up to date.

```html
<input n-bind-value="query" n-bind-disabled="$fetching">
```

- The name is the DOM property, all lowercase: `n-bind-textcontent` sets `textContent`, `n-bind-htmlfor` sets `htmlFor` (the `for` attribute), and `n-bind-arialabel` sets `ariaLabel` (`aria-label`). Nagi logs an error for a property the element does not have, or cannot write.
- `undefined` writes an empty text to a property that holds text, such as `value`, `title` or `href`, so a value not there yet is not shown as the word "undefined". Other values are written as they are.
- A promise sets the property when it resolves. When the binding runs again before it resolves, the older result is dropped.
- HTML put in with `n-bind-innerhtml` is not set up: its `n-*` attributes do nothing. Bring HTML from the server in with a [response](#responses) instead.

An async binding (one that gives a promise, such as `load(id)` with an async `load`) follows only the names it reads before its first `await`. In the async function it calls, read the names first, as in `const { id, lang } = this; const data = await load(id)`. Don't assign, after an `await`, a name read before it, as `items = [...items, ...await load(page)]` does: each write runs it again, with no end. Assign such a name from the `n-on-*` handler that loads it.

Attributes with no writable property, such as most SVG attributes (`d`, `viewBox`, `href` of `<use>`), cannot be bound. Set them from a `$watch` made in `n-on-init`, which stops when the element is torn down:

```html
<svg><use n-on-init="$watch(() => $el.setAttribute('href', open ? '#icon-open' : '#icon-closed'))"></use></svg>
```

### Classes, styles and `data-*`

| Attribute | Effect |
|---|---|
| `n-bind-class="…"` | Adds the classes of a string, an array, or an object's keys whose values are truthy, and takes off the ones it added that are no longer there. Classes written in the HTML stay |
| `n-bind-class.<name>="…"` | Toggles one class |
| `n-bind-style.<css-name>="…"` | Sets one style, `--custom` properties included. `null`, `undefined` or `false` removes it |
| `n-bind-dataset.<name>="…"` | Sets `data-<name>`. `null`, `undefined` or `false` removes it |

```html
<li n-bind-class="{ done: item.done, active: item.id === current }"
    n-bind-style.--progress="item.progress + '%'"></li>
```

### `n-on-<event>`

Runs statements when the event fires. The event is `e`, and the handler can `await`. Any event works, custom ones included, as long as its name is lowercase.

```html
<button n-on-click="count++; $dispatch('changed', { count })">+1</button>
```

| Modifier | Effect |
|---|---|
| `.prevent` | Calls `e.preventDefault()` |
| `.stop` | Calls `e.stopPropagation()` |
| `.once` | Runs only the first time |
| `.window` | Listens on `window` |
| `.debounce<ms>` | Waits until the events stop for `<ms>`, then runs once |

```html
<form method="post" action="/save" n-on-submit.prevent="$submit(e)">…</form>
<input n-on-input.debounce300="$get('/search', { q: $el.value })">
```

- The value is statements, not a function: `n-on-click="() => save()"` only makes a function, and Nagi warns about it. Write `n-on-click="save()"`.
- After `.debounce<ms>` waits, or after an `await`, the event has already been delivered: `e.preventDefault()` and `e.stopPropagation()` have no effect. Use `.prevent` and `.stop`, which act before the wait.

### `n-ref`

Puts the element in its scope's `$refs` under the given name.

```html
<div n-scope>
  <button n-on-click="$refs.dialog.showModal()">Open</button>
  <dialog n-ref="dialog">…</dialog>
</div>
```

- Outside any scope (on an element with no `n-scope` and none around it), Nagi logs an error and ignores it.
- Inner scopes find the refs of outer scopes too, the nearer scope first.
- An element with `n-scope` goes into the `$refs` of the scope around it, or into its own when no scope is around it.
- Read `$refs` in `n-on-*`. A binding that reads `$refs` does not run again when refs come and go.
- Give each element its own name.

### `n-form`

Copies the value of each named field inside it into the scope of the `n-form` element (its own, or the one around it), as the user changes it, even for fields inside inner scopes.

```html
<form method="post" action="/signup" n-scope n-form n-on-submit.prevent="$submit(e)">
  <input name="email" type="email">
  <button n-bind-disabled="$fetching">Sign up</button>
  <p n-bind-hidden="!email">We will write to <span n-bind-textcontent="email"></span>.</p>
</form>
```

What each field gives:

| Field | Value |
|---|---|
| Checkbox with no `value` | `true` or `false` |
| Checkboxes with a `value` | The list of the checked values of the boxes with that name, even when there is one box |
| Radio group | The checked value |
| Number field | A number, `undefined` when empty |
| Range field | A number |
| File field | Its `FileList` |
| Multiple select | A list |
| Other `input`, `select` and `textarea` | A string |

- Give each checkbox of a group its own `value`.
- Values flow from the fields to the scope. Write the first value in the field's HTML. Assigning the name does not change the field.
- A field whose value a binding sets, such as with `n-bind-value`, `n-bind-checked` or `n-bind-selected` on an option, is read again after each write, so its name follows, as in `<input name="slug" n-bind-value="slugify(title)">`. A binding that changes a field's own value as it is typed, such as one that upper-cases it, moves the cursor to the end; change such a value from `n-on-change`.
- `n-form` needs a scope, on its element or around it.
- The form owns the names of its fields: don't also define them in `data-*`, `n-scope` or `n-let-*`. Give each field of a scope its own name; only radios of one group, and checkboxes with a `value`, share one.
- A name keeps its value when its fields are swapped out. To send only the fields on the page, send the form rather than the scope.
- A name like `first-name` is not a valid variable name; read it as `this['first-name']`, or use names like `firstName`.
- For custom elements, use `n-on-*`, as in `n-on-input="this.date = $el.value"`.

### `n-ignore`

Nagi leaves the element and everything inside it alone.

## `data-*` attributes

Use `data-*` for values the server writes into the HTML. They are constants, named as in `dataset` (`data-row-url` is `rowUrl`), and expressions read them by name:

- The `data-*` of an `n-scope` element are constants of its scope. Expressions read them as any other name of the scope, inner scopes included.
- The `data-*` of any other element are constants of its own `n-bind-*` and `n-on-*`, except one it writes itself with `n-bind-dataset.<name>`. The element does not become a scope: its requests, `$refs` and `this` are those of the scope around it. Its constants hide names of the scopes of the same name, a field's included.

```html
<ul n-scope data-csrf="…">
  <li><button data-move-url="/items/42/move" n-on-click="$post(moveUrl, { csrf })" n-bind-disabled="$fetching">Move</button></li>
  <li><button data-move-url="/items/43/move" n-on-click="$post(moveUrl, { csrf })" n-bind-disabled="$fetching">Move</button></li>
</ul>
```

- Nagi reads them once, when it makes the scope or sets up the element. They are strings, and changing the attribute later does not change them.
- Assigning one throws a `TypeError`.
- `n-scope` can read the constants of its element, so they can be passed to a function that makes the scope: `n-scope="makeMedia(mediaId)"`. `n-let-*` can read them too: `n-let-limit="Number(limit)"`.
- `n-scope` or `n-let-*` giving a name a `data-*` of the element already gives logs an error, and the scope keeps the constant.
- The `data-*` of other elements, such as a parent without `n-scope`, are not names. Read them with `$el.dataset.<name>` or `$el.closest(…)`.

## Helpers

Every scope has these names. They are not sent with the scope. Names that start with `$` are Nagi's: defining one in `data-*`, `n-scope`, `n-let-*` or as a field name logs an error and leaves it out. Don't assign them.

| Helper | Description |
|---|---|
| `$get(url, data, options)` | Sends a GET request. `$post`, `$put`, `$patch` and `$delete` send the other methods. See [Requests](#requests) |
| `$fetch(url, method, data, options)` | Sends a request with any method |
| `$submit(data, options)` | Sends a form where the browser would send it, by its `action` and `method`. See [Requests](#requests) |
| `$abort()` | Aborts every request of the scope, writes included, and drops the abortable debounces waiting in it |
| `$fetching` | `true` while the scope has a request in flight |
| `$refs` | The elements named by `n-ref`, in this scope and outer ones |
| `$dispatch(name, detail, options)` | Dispatches a bubbling event from the element. `options` are those of `CustomEvent` |
| `$watch(fn)` | Runs `fn`, and again whenever a name it read changes |
| `$debounce(fn, ms, options)` | Runs `fn` once calls have stopped for `ms` |
| `$persist(name, key)` | Keeps a name of the scope in `localStorage` |

**`$watch(fn)`.** The watch belongs to the element it is made from and stops when that element is torn down. An async `fn` follows only the names it reads before its first `await`, and must not assign them after it, as with an async binding.

**`$debounce(fn, ms, { key, abortable })`.** Calls from the same element count as one, so only the last runs. To keep calls apart, pass a `key`: calls from the same element with the same key count as one. `abortable: true` drops a run still waiting when the scope starts a request.

**`$persist(name, key)`.** Call it from `n-on-init`. It sets the name to the stored value, if there is one, and from then on saves the name as JSON whenever it changes. The key is `_nagiProp-<name>` unless given, the same on every page of the origin.

**Where helpers act from.** Helpers named bare in `n-on-*` and `n-bind-*` (`$dispatch`, not `this.$dispatch`) act from their element, even after an `await`. Called through `this`, as in a method of the scope, they act from that element until the first `await`, and from the scope's element after it.

## Requests

A request sends only the data you pass:

- **An object.** Arrays repeat the key, and files are sent as `FormData`. `null` and `undefined` are left out, so an empty number field is not sent.
- **The scope, as `this`.** Its own names are sent, not its `data-*` constants, nor those of outer scopes, nor Nagi's.
- **A form, an element inside one, or a submit event**, to send the form's fields.
- **`FormData`, `URLSearchParams` or a query string.**

```html
<button n-on-click="$delete(`/items/${id}`)" n-bind-disabled="$fetching">Delete</button>
<button data-page="2" n-on-click="$get('/items', { page })">More</button>
```

- GET, HEAD and DELETE put the data in the query string, without files (Nagi warns); other methods send it as the body.
- Every request has an `n-request: true` header. Nagi sends no other header and no JSON body: it is made for a server of your own that answers with HTML. Send a CSRF token as data, as with `csrf` in [`data-*` attributes](#data--attributes). GET, HEAD and DELETE put it in the query string, so it shows in the URL.
- The helpers return a promise that resolves once the request is over, after its [events](#events): with the `e.detail` of `fetchdone` or `fetcherr`, with `{ url, aborted: true }` for a request aborted before its response arrives, or with `{ url, status, redirect }` when `fetchredirect` is cancelled. It never rejects, and it does not resolve when Nagi goes to the URL of `n-redirect`. Await it to send one request after another:

```html
<input type="file" multiple
       n-on-change="for (const file of e.target.files) {
                      const res = await $post('/upload', { file });
                      if (res.status !== 200) break;
                    }">
```

**`$submit(data, options)`** sends the form of `data`, which is a form, an element inside one, or a submit event, where the browser would send it: to the submitter's `formaction` or else the form's `action`, with its `formmethod` or else the form's `method`. A button passed in is the submitter.

```html
<form method="post" action="/save" n-scope n-on-submit.prevent="$submit(e)">
  …
  <button n-bind-disabled="$fetching">Save</button>
</form>
```

- As in the browser, a form with no `action` goes to the page's URL, any method but `post` is GET, and a GET puts the fields in place of the query of the URL.
- A form whose method is `dialog` sends nothing; Nagi warns.
- Without JavaScript, or without `$submit`, the browser sends the same form to the same place and loads the response as a page.

`options` can hold:

| Option | Effect |
|---|---|
| `timeout` | Aborts the request after this many milliseconds, with a `fetcherr` |

How a scope's requests go together:

- **Any request stops the scope's read.** A scope runs one read (GET, HEAD or OPTIONS) at a time. A new request the scope sends, a write such as POST included, aborts the read in flight and drops the abortable debounces waiting in the scope. Put reads and writes that have nothing to do with each other, or reads that should run side by side, in separate scopes.
- **Writes are never cut off** by other requests.
- **Each call sends a request.** A second press sends a second one. To keep a button or a form from sending twice, write `n-bind-disabled="$fetching"` on the button, in the scope that sends: it is disabled from the first press until the response is in.

## Responses

The response is HTML. Each top-level element with an `id` updates the element with the same `id` on the page, as `n-swap` on the response's element says:

| `n-swap` | Effect |
|---|---|
| `outer` (default) | Replaces the element |
| `inner` | Replaces its children |
| `before` / `after` | Inserts the response's children before or after it |
| `prepend` / `append` | Inserts them at the start or end of it |

For example, the server responds with:

```html
<div id="cart-count">3</div>
<ul id="items" n-swap="append">
  <li>New item</li>
</ul>
```

- What comes in is set up like the rest of the page, and what it replaces is torn down.
- A top-level element with no `id`, or with an `id` that is not on the page, is skipped with a warning; one with an unknown `n-swap` is skipped with an error.
- `<script>` elements in the response do not run. Write behaviour with `n-on-init` and the other attributes.
- A swap builds what it replaces anew, so a field inside loses its focus, its cursor and its scroll position. Don't swap a region that holds the field being typed in, such as a search box that searches as you type: answer with the results only.
- An error response (not 2xx) is swapped in only if it has top-level elements whose `id`s are on the page.

**Transitions.** When an `outer` or `inner` swap replaces an element with a new one of the same `id` and tag, the new one first shows the old one's `class`, `style`, `height` and `width`. In the next frame it takes back the look it had after set-up and its init handlers, and its class and style bindings run again, so CSS transitions run. `before`, `after`, `prepend` and `append` replace nothing, so their elements do not transition.

| Response header | Effect |
|---|---|
| `n-redirect: <url>` | Goes to the URL instead, after a cancelable `fetchredirect`. Nothing is swapped, and no `fetcherr` or `fetchdone` is sent |
| `n-replace-url: <url>` | Replaces the URL in the address bar, even when nothing is swapped |

To leave the page, as when a request needs a login, answer with `n-redirect`, not an HTTP redirect: `fetch` follows a redirect by itself, and Nagi swaps in the page it lands on.

## Events

| Event | When |
|---|---|
| `init` | An element with `n-on-*`, or with an `n-bind-*` whose property Nagi accepts, is set up. It fires once everything set up with it (on load, by a whole response, or by `nagi.init`) is bound and `$refs` are up to date, so a handler can reach the elements inside and the rest of the response |
| `destroy` | An element that got `init` is about to be removed by a swap, or is passed to `nagi.destroy` |
| `fetcherr` | A request fails or times out, or its response is not 2xx and has no `n-redirect`. `e.detail` has `url`, `status`, `text`, `err` and `swapped` |
| `fetchredirect` | Nagi is about to follow `n-redirect`. `e.detail` has `url`. Cancel it with `e.preventDefault()` to stay |
| `fetchdone` | A request got a 2xx response, after any HTML in it is swapped in and the request is no longer counted in `$fetching`. `e.detail` has `url` (the one requested, with any query string Nagi added from the data), `status` and `swapped` (whether any element was swapped). Not sent for `n-redirect` |

- `init` and `destroy` do not bubble.
- A request aborted before its response arrives sends no `fetcherr` and no `fetchdone`: a read cut off by a newer request of the scope or by the teardown of its element, and any request stopped by `$abort()`. A request that runs out of its `timeout` sends `fetcherr`.
- Elements an `init` handler adds need `nagi.init`.
- The `fetch*` events are sent to the element that made the request, and bubble. Listen with `.window` to catch them all:

```html
<body n-on-fetcherr.window="alert(`Failed: ${e.detail.status ?? e.detail.err}`)">
```

- A request whose element was torn down before it finished, as when the response replaces the element that sent it, sends its `fetch*` events to `document`. Catch them with `.window`.

## Changing the page from scripts

Nagi sets up the page when it loads, and what responses bring in. When another script adds or removes elements, tell Nagi with the global `nagi`, and reach a scope from such a script with `nagi.scope`:

| Function | Description |
|---|---|
| `nagi.init(el)` | Sets up `el` and what is inside it that is not set up yet, in the scopes around it. Call it on the outermost element added, once it is in the page. Calling it again does nothing more |
| `nagi.destroy(el)` | Tears down `el` and what is inside it as a swap would: sends `destroy` to the elements that got `init`, stops its bindings, listeners, timers and reads, and takes it out of `$refs`. Call it before or after removing `el` |
| `nagi.scope(el)` | Gives the scope of `el`, the one `this` is in its expressions: that of the nearest element with `n-scope`, `el` included. Assigning its names updates the page as a handler would. `undefined` when there is none |

```js
nagi.destroy(row);
row.remove();
```

- An element whose `n-*` attributes change needs `nagi.destroy` and then `nagi.init`.
