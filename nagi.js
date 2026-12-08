// Nagi v0.10.0
// Forked from Nomini (https://github.com/nonnorm/nomini)
// Inspired by aidenybai/dababy
// Copyright (c) 2025 nonnorm
// Copyright (c) 2026 Akira Tempaku
// Licensed under the MIT License.

(() => {
    const log = (level) => (message, ...rest) => console[level](`[Nagi] ${message}`, ...rest);
    const error = log("error");
    const warn = log("warn");
    const failedToRun = (fn, el, label) => (err) => error("failed to run:", fn, "\n", err, "in", el, label);

    const constant = (key) => {
        throw new TypeError(`[Nagi] cannot assign to a constant: ${String(key)}`);
    };

    let current = { el: null, run: null, site: null, gen: 0 };

    const within = (context, fn) => {
        const prev = current;
        current = context;
        try {
            return fn();
        } finally {
            current = prev;
        }
    };

    const runWithEl = (el, fn, run = null, site = null) => within({ el, run, site, gen: genOf(el) }, fn);

    const dispatch = (el, name, opts) => el.dispatchEvent(new CustomEvent(name, { bubbles: true, detail: {}, ...opts }));

    const failed = Symbol();

    const descriptorOf = (obj, prop) => {
        for (let o = obj; o; o = Object.getPrototypeOf(o)) {
            const found = Object.getOwnPropertyDescriptor(o, prop);
            if (found) return found;
        }
    };

    const define = (obj, key, value) => Object.defineProperty(obj, key, { value, writable: true, enumerable: true, configurable: true });

    const noNames = Object.freeze(Object.create(null));

    const evaluate = (expression, data, thisArg, el, name, bound = false, elementNames = noNames) => {
        try {
            return new Function("__nagi", "__data", "__element", `with(__nagi) with(__data) with(__element) {return (${expression}\n)}`).call(thisArg, layerOf(data, el, bound && name), data, elementNames);
        } catch (err) {
            error("failed to evaluate:", expression, "\n", err, "in", el, name);
            return failed;
        }
    };

    const records = new WeakMap();
    const recordOf = (el) => records.get(el) ?? records.set(el, { gen: 0 }).get(el);
    const stateOf = (el) => records.get(el) ?? {};
    const genOf = (el) => stateOf(el).gen ?? 0;
    const outdated = ({ el, gen }) => genOf(el) !== gen;
    const onDrop = (el, fn) => (recordOf(el).cleanup ||= []).push(fn);

    const leftAlone = (el) => {
        for (; el; el = el.parentElement) if (stateOf(el).broken || el.hasAttribute("n-ignore")) return true;
        return false;
    };

    const queryAttr = (el, selector) =>
        [...(el.matches(selector) ? [el] : []), ...el.querySelectorAll(selector)].filter((found) => !leftAlone(found));

    const scopeOf = (el) => {
        for (; el; el = el.parentElement) if (stateOf(el).scope) return stateOf(el).scope;
    };

    const scopes = new WeakMap();
    const internalsOf = (scope) => scopes.get(scope);

    const hostOf = (st) => current.el ?? st.el;
    const cannotStart = (st) => outdated(current) || outdated(st);

    let batch = null;

    const batched = (fn, roots = []) => {
        if (batch) {
            batch.roots.push(...roots);
            return fn();
        }
        const mine = (batch = { runs: [], inits: [], roots: [...roots] });
        try {
            return fn();
        } finally {
            batch = null;
            new Set(mine.runs).forEach((run) => run());
            mine.inits.forEach((el) => {
                if (!stateOf(el).initDue || !el.isConnected) return;
                recordOf(el).initDue = false;
                dispatch(el, "init", { bubbles: false });
            });
        }
    };

    const atOnce = (fn, roots) => runWithEl(null, () => batched(fn, roots));

    const tracker = () => {
        const deps = new Map();
        const track = (key) => {
            if (!current.run) return;
            const runs = deps.get(key) ?? deps.set(key, new Set()).get(key);
            runs.add(current.run);
            current.run.deps.add(runs);
        };
        const trigger = (keys, cause, holdable = false) => {
            const runs = new Set(keys.flatMap((key) => [...(deps.get(key) ?? [])]));
            if (holdable && batch) batch.runs.push(...runs);
            else runs.forEach((run) => run(cause));
        };
        return { track, trigger };
    };

    const refKeys = Symbol();

    const refsOf = (outerRefs) => {
        const { track, trigger } = tracker();
        return new Proxy(Object.create(outerRefs ?? Object.prototype), {
            get: (target, name) => {
                track(name);
                return target[name];
            },
            has: (target, name) => {
                track(name);
                return name in target;
            },
            set: (target, name, value) => {
                const had = Object.hasOwn(target, name);
                if (had && target[name] === value) return true;
                define(target, name, value);
                trigger(had ? [name] : [name, refKeys], name, true);
                return true;
            },
            deleteProperty: (target, name) => {
                if (!Object.hasOwn(target, name)) return true;
                delete target[name];
                trigger([name, refKeys], name, true);
                return true;
            },
            ownKeys: (target) => {
                track(refKeys);
                return Reflect.ownKeys(target);
            },
        });
    };

    const layerOf = (data, el, site) => {
        const context = { el, site, gen: genOf(el) };
        const helped = scopes.has(data);
        const made = {};
        return new Proxy(made, {
            has: (_, name) => name === "$el" || (helped && helperNames.has(name)),
            get: (_, name) => {
                if (name === "$el") return el;
                if (!helped || !helperNames.has(name)) return undefined;
                if (!site || !Object.hasOwn(helpers, name)) return data[name];
                return (made[name] ||= (...args) => within({ ...current, ...context }, () => data[name](...args)));
            },
        });
    };

    const unlink = (run) => {
        run.deps.forEach((deps) => deps.delete(run));
        run.deps.clear();
        run.children.forEach(kill);
        run.children = [];
    };

    const kill = (run) => {
        run.gone = true;
        stateOf(run.el).runs?.delete(run);
        unlink(run);
    };

    let runCount = 0;
    const NativePromise = (async () => {})().constructor;

    const watch = (fn, el, attr, label = "$watch") => {
        const fail = failedToRun(fn, el, label);
        const run = (cause) => {
            if (run.gone || run === current.run) return;
            if (run.active) {
                run.dirty = true;
                if (cause !== undefined) run.cause = cause;
                return;
            }
            run.active = true;
            try {
                let times = 0;
                do {
                    run.dirty = false;
                    unlink(run);
                    try {
                        const value = runWithEl(el, fn, run);
                        if (value instanceof NativePromise) value.catch((err) => run.gone || fail(err));
                    } catch (err) {
                        fail(err);
                    }
                } while (run.dirty && !run.gone && ++times < 100);
                if (run.gone) unlink(run);
                else if (run.dirty) {
                    error("stopped running after 100 times:", fn, "in", el, label, "kept changing:", run.cause ?? "a name it read");
                    kill(run);
                }
            } finally {
                run.active = false;
            }
        };
        Object.assign(run, { el, attr, deps: new Set(), children: [] });
        (recordOf(el).runs ||= new Set()).add(run);
        run.key = current.run ? `${current.run.key}.${current.run.children.length}` : `run${++runCount}`;
        current.run?.children.push(run);
        run();
        return run;
    };

    const stopScope = (st) => {
        st.read?.abort();
        st.abort.abort();
        st.abort = new AbortController();
    };

    const requestOf = (url, method, data, el) => {
        const body = runWithEl(el, () => bodyOf(data));
        const entries = [...body];
        const fetchInit = { headers: { "n-request": true }, method };
        if (/^(GET|HEAD|DELETE)$/.test(method)) {
            const texts = entries.filter(([, value]) => typeof value === "string");
            if (texts.length < entries.length) warn("files are not sent with", method, url);
            url = withQuery(url, String(new URLSearchParams(texts)));
        } else fetchInit.body = body;
        const reading = /^(GET|HEAD|OPTIONS)$/.test(method);
        const write = !reading && `${method} ${url} ${fetchInit.body ? new URLSearchParams(sentOf(entries)) : ""}`;
        return { url, fetchInit, reading, write };
    };

    const applyResponse = (res, text, url) => {
        const replace = res.headers.get("n-replace-url");
        if (replace) {
            try {
                history.replaceState(history.state, "", replace);
            } catch (err) {
                warn("cannot replace the URL with", replace, err);
            }
        }
        const fragments = fragmentsOf(text);
        const swapped = (res.ok || fragments.some((child) => child.id && document.getElementById(child.id))) && swap(fragments) > 0;
        if (!res.ok) throw Object.assign(new Error(`${res.status} ${res.statusText}`), { status: res.status, text, swapped });
        return { url, status: res.status, swapped };
    };

    const request = (st, to, method, data, options) => {
        const { timeout, dedupe } = options ?? {};
        const el = hostOf(st);
        const stale = cannotStart(st);
        const gen = genOf(el);
        const report = (name, detail, cancelable = false) =>
            dispatch(!stale && el.isConnected && genOf(el) === gen ? el : document, name, { detail, cancelable });

        method = (method || "GET").toUpperCase();
        const { url, fetchInit, reading, write } = requestOf(String(to), method, data, el);
        const deduped = dedupe !== false && write;
        if (deduped && [...st.requests.values()].includes(deduped)) return void report("fetchskip", { method, url });

        const controller = new AbortController();
        const { signal } = controller;
        if (!stale) {
            stopScope(st);
            if (reading) st.read = recordOf(el).read = controller;
        }
        st.requests.set(controller, deduped);
        if (st.requests.size === 1) st.trigger(["$fetching"], "$fetching");

        const late = new DOMException("The request timed out.", "TimeoutError");
        const timer = Number.isFinite(timeout) && timeout > 0 && setTimeout(() => controller.abort(late), Math.min(timeout, 2147483647));
        let received = false;
        let done = null;

        fetch(url, { ...fetchInit, signal })
            .then(async (res) => {
                const redirect = res.headers.get("n-redirect");
                if (redirect) {
                    res.body?.cancel();
                    if (!signal.aborted && report("fetchredirect", { url: redirect }, true)) location.assign(redirect);
                    return;
                }
                const text = await readText(res.body);
                if (signal.aborted) return;
                received = true;
                done = applyResponse(res, text, url);
            })
            .catch((err) => {
                if (signal.reason === late) err = late;
                else if (signal.aborted && !received) return;
                report("fetcherr", { err, url, status: err?.status, text: err?.text, swapped: !!err?.swapped });
            })
            .finally(() => {
                clearTimeout(timer);
                st.requests.delete(controller);
                if (!st.requests.size) st.trigger(["$fetching"], "$fetching");
                if (done) report("fetchdone", done);
            });
    };

    const send = (method) => (st, url, data, options) => request(st, url, method, data, options);

    const helpers = {
        $get: send("GET"),
        $post: send("POST"),
        $put: send("PUT"),
        $patch: send("PATCH"),
        $delete: send("DELETE"),
        $fetch: request,
        $submit(st, data, options) {
            const to = submitted(data);
            if (to) request(st, to.url, to.method, data, options);
        },
        $abort(st) {
            st.requests.forEach((_, controller) => controller.abort());
            stopScope(st);
        },
        $watch(st, fn) {
            if (!cannotStart(st)) watch(fn, hostOf(st));
        },
        $dispatch(st, name, detail, opts) {
            dispatch(hostOf(st), name, { detail, ...opts });
        },
        $debounce(st, fn, ms, options) {
            if (cannotStart(st)) return;
            const el = hostOf(st);
            const site = current.run?.key ?? current.site ?? "";
            const { key = `\0${site}`, abortable } = typeof options === "object" && options ? options : { abortable: options };
            const signal = abortable && st.abort.signal;
            const timers = (recordOf(el).timers ||= new Map());
            clearTimeout(timers.get(key));
            timers.set(key, setTimeout(() => {
                timers.delete(key);
                if (!signal?.aborted) runWithEl(el, fn, null, site);
            }, ms));
        },
        $persist(st, prop, key) {
            if (cannotStart(st)) return;
            const { scope } = st;
            key ||= `_nagiProp-${prop}`;
            try {
                const text = localStorage.getItem(key);
                if (text) scope[prop] = JSON.parse(text);
            } catch (err) {
                warn("cannot read the stored value of", prop, "\n", err);
            }
            let warned = false;
            watch(() => {
                const value = scope[prop];
                try {
                    const text = JSON.stringify(value);
                    if (text === undefined) localStorage.removeItem(key);
                    else localStorage.setItem(key, text);
                } catch (err) {
                    if (!warned) warn("cannot save the stored value of", prop, "\n", err);
                    warned = true;
                    try {
                        localStorage.removeItem(key);
                    } catch {}
                }
            }, hostOf(st), undefined, "$persist");
        },
    };

    const helperNames = new Set(["$fetching", "$refs", ...Object.keys(helpers)]);

    const fileIds = new WeakMap();
    let fileCount = 0;
    const fileIdOf = (file) => fileIds.get(file) ?? fileIds.set(file, ++fileCount).get(file);

    const isBlob = (value) => typeof value?.arrayBuffer === "function";
    const isListOf = (value, method) => typeof value?.[method] === "function" && typeof value[Symbol.iterator] === "function";

    const formOf = (data) => {
        const isEvent = typeof data?.preventDefault === "function";
        const node = isEvent ? data.target : data;
        const button = node?.closest?.("button, input[type=submit], input[type=image]");
        const form = node?.tagName === "FORM" ? node : (button ?? node)?.form ?? node?.closest?.("form");
        const submitter = (isEvent && data.submitter) || null;
        return form && { form, submitter, button: button?.form === form ? button : null };
    };

    const formBody = (data) => {
        const found = formOf(data);
        if (!found) {
            warn("no form to send for:", data);
            return new URLSearchParams();
        }
        const { form, submitter, button } = found;
        const body = new FormData(form, submitter || undefined);
        if (button?.name && button !== submitter) body.append(button.name, button.value);
        return body;
    };

    const submitted = (data) => {
        const found = formOf(data);
        if (!found) return warn("no form to submit for:", data);
        const { form } = found;
        const sender = found.submitter ?? found.button;
        const attribute = (own, name) => (sender?.hasAttribute(own) ? sender.getAttribute(own) : form.getAttribute(name)) ?? "";
        const asked = attribute("formmethod", "method").toLowerCase();
        if (asked === "dialog") return warn("a form whose method is dialog sends no request:", form);
        const method = asked === "post" ? "POST" : "GET";
        const url = new URL(attribute("formaction", "action") || document.URL, document.baseURI);
        if (method === "GET") url.search = "";
        return { url: url.href, method };
    };

    const textOf = (item) => {
        if (typeof item === "symbol") return;
        if (item !== Object(item)) return String(item);
        if (item instanceof Date) return isNaN(item) ? undefined : item.toISOString();
        try {
            const text = String(item);
            if (!text.startsWith("[object ")) return text;
        } catch {}
    };

    const objectBody = (data) => {
        const pairs = Object.keys(data ?? {}).flatMap((key) =>
            [data[key]]
                .flat()
                .flatMap((item) => (isListOf(item, "item") ? [...item] : [item]))
                .flatMap((item) => {
                    if (item == null || typeof item === "function") return [];
                    const value = isBlob(item) ? item : textOf(item);
                    if (value === undefined) warn("cannot send:", key, item);
                    return value === undefined ? [] : [[key, value]];
                }),
        );
        const body = pairs.some(([, value]) => isBlob(value)) ? new FormData() : new URLSearchParams();
        pairs.forEach(([key, value]) => body.append(key, value));
        return body;
    };

    const bodyOf = (data) => {
        if (typeof data === "string") return new URLSearchParams(data);
        if (scopes.has(data)) return objectBody(data);
        if (typeof data?.preventDefault === "function" || data?.nodeType === 1) return formBody(data);
        return isListOf(data, "append") ? data : objectBody(data);
    };

    const withQuery = (url, query) => {
        if (!query) return url;
        const hashAt = url.includes("#") ? url.indexOf("#") : url.length;
        const path = url.slice(0, hashAt);
        const joiner = !path.includes("?") ? "?" : /[?&]$/.test(path) ? "" : "&";
        return path + joiner + query + url.slice(hashAt);
    };

    const sentOf = (entries) =>
        entries.map(([key, value]) => [
            key,
            typeof value === "string" ? value : value.size || value.name ? `\0file${fileIdOf(value)}` : "\0empty",
        ]);

    const readText = async (body) => {
        let text = "";
        if (!body) return text;
        const stream = body.pipeThrough(new TextDecoderStream()).getReader();
        for (let chunk; !(chunk = await stream.read()).done; ) text += chunk.value;
        return text;
    };

    const fragmentsOf = (text) => {
        const template = document.createElement("template");
        template.innerHTML = text;
        return [...template.content.children];
    };

    const drop = (el) =>
        atOnce(() => {
            const nodes = [el, ...el.querySelectorAll("*")];
            nodes.forEach((node) => stateOf(node).bound && !stateOf(node).initDue && dispatch(node, "destroy", { bubbles: false }));
            nodes.forEach((node) => {
                const record = stateOf(node);
                const st = internalsOf(record.scope ?? record.own);
                if (st) stopScope(st);
                record.read?.abort();
                record.runs?.forEach(kill);
                record.cleanup?.forEach((clean) => clean());
                record.timers?.forEach(clearTimeout);
                records.set(node, { gen: genOf(node) + 1 });
            });
        });

    const init = (roots) => atOnce(() => setUp(roots), roots);

    const swapOne = (fragment, morphed) => {
        const strategy = fragment.getAttribute("n-swap") || "outer";
        const target = fragment.id && document.getElementById(fragment.id);
        if (!fragment.id) return warn("a fragment of the response has no id:", fragment);
        if (!target) return warn(`no element on the page for #${fragment.id}:`, fragment);
        if (!/^(inner|outer|before|after|prepend|append)$/.test(strategy)) return error("invalid n-swap:", strategy, fragment);

        const outer = strategy === "outer";
        const old = outer ? [target] : strategy === "inner" ? [...target.children] : [];
        const nodes = outer ? [fragment] : [...fragment.childNodes];
        const roots = nodes.filter((node) => node.nodeType === 1);
        morphed.push(...cssMorph(roots, old, morphed));
        old.forEach(drop);
        target[{ outer: "replaceWith", inner: "replaceChildren" }[strategy] ?? strategy](...nodes);
        init(roots);
        return true;
    };

    const swap = (fragments) => {
        const morphed = [];
        try {
            return batched(() => fragments.filter((fragment) => swapOne(fragment, morphed)).length);
        } finally {
            settle(putOld(morphed));
        }
    };

    const lookAttrs = ["style", "class", "height", "width"];

    const looksOf = (el) => Object.fromEntries(lookAttrs.map((attr) => [attr, el.getAttribute(attr)]));

    const putLooks = (el, looks) =>
        lookAttrs.forEach((attr) => (looks[attr] != null ? el.setAttribute(attr, looks[attr]) : el.removeAttribute(attr)));

    const unbound = (el, value) => value && (classesOf(value).filter((name) => !stateOf(el).classes?.has(name)).join(" ") || null);

    const cssMorph = (roots, old, earlier) => {
        const byId = new Map();
        old.flatMap((el) => [el, ...el.querySelectorAll("[id]")]).forEach((el) => el.id && !byId.has(el.id) && byId.set(el.id, el));
        const looks = new Map(earlier);
        return roots.flatMap((root) =>
            queryAttr(root, "[id]").flatMap((newEl) => {
                const oldEl = byId.get(newEl.id);
                return oldEl?.tagName === newEl.tagName ? [[newEl, looks.get(oldEl) ?? looksOf(oldEl)]] : [];
            }),
        );
    };

    const putOld = (morphs) =>
        morphs.flatMap(([newEl, old]) => {
            const now = looksOf(newEl);
            if (!newEl.isConnected || lookAttrs.every((attr) => now[attr] === old[attr])) return [];
            putLooks(newEl, old);
            return [[newEl, { ...now, class: unbound(newEl, now.class) }]];
        });

    const settle = (moving) => {
        if (!moving.length) return;
        void document.documentElement.offsetWidth;
        requestAnimationFrame(() =>
            moving.forEach(([newEl, looks]) => {
                putLooks(newEl, looks);
                [...(stateOf(newEl).runs ?? [])].filter((run) => lookAttrs.includes(run.attr)).forEach((run) => run());
            }),
        );
    };

    const reserved = (key, el) => {
        if (!key.startsWith("$") && key !== "__proto__") return false;
        error("this name is Nagi's own:", key, el);
        return true;
    };

    const fromOuter = (outer, name) => {
        const value = outer[name];
        if (typeof value !== "function") return value;
        const { bound } = internalsOf(outer);
        return bound.get(value) ?? bound.set(value, new Proxy(value, { apply: (fn, _, args) => Reflect.apply(fn, outer, args) })).get(value);
    };

    const withNames = (constants, outer, fn) => {
        let open = true;
        const names = new Proxy(Object.create(null), {
            has: (_, name) => open && typeof name === "string" && (Object.hasOwn(constants, name) || (!!outer && name in outer)),
            get: (_, name) => (Object.hasOwn(constants, name) ? constants[name] : outer && fromOuter(outer, name)),
        });
        try {
            return fn(names);
        } finally {
            open = false;
        }
    };

    const constantsOf = (el, written = []) =>
        Object.fromEntries(Object.entries(el.dataset).filter(([key]) => !reserved(key, el) && !written.includes(key)));

    const namesOf = (el, written) => new Proxy({ __proto__: null, ...constantsOf(el, written) }, { set: (_, key) => constant(key) });

    const camelCase = (name) => name.replace(/-(\w)/g, (_, c) => c.toUpperCase());

    const baseOf = (el, outer, constants) => {
        const base = el.getAttribute("n-scope").trim();
        const made = base ? runWithEl(el, () => withNames(constants, outer, (names) => evaluate(base, names, Object.freeze({}), el, "n-scope"))) : {};
        try {
            if (made !== null && typeof made === "object" && typeof made.then !== "function") {
                const descriptors = Object.getOwnPropertyDescriptors(made);
                for (const [key, d] of Object.entries(descriptors)) {
                    const given = Object.hasOwn(constants, key);
                    if (given) error("a data-* of the element already gave the scope this name:", key, el);
                    if (given || reserved(key, el)) delete descriptors[key];
                    d.configurable = true;
                    if ("value" in d) d.writable = true;
                }
                Object.entries(constants).forEach(([key, value]) => (descriptors[key] = { value, configurable: true }));
                return Object.create(Object.getPrototypeOf(made), descriptors);
            }
            if (made !== failed) error("n-scope must give an object, so Nagi leaves the element alone:", base, el);
        } catch (err) {
            error("failed to read the object of n-scope, so Nagi leaves the element alone:", base, el, "\n", err);
        }
        return failed;
    };

    const reactive = (raw, outer, el) => {
        const { track, trigger } = tracker();
        const st = {
            el,
            gen: genOf(el),
            raw,
            trigger,
            refs: refsOf(outer && internalsOf(outer).refs),
            helpers: {},
            bound: new WeakMap(),
            fields: new Map(),
            requests: new Map(),
            abort: new AbortController(),
        };
        st.scope = new Proxy(raw, {
            has(obj, prop) {
                if (helperNames.has(prop)) return false;
                if (prop in obj) return true;
                track(prop);
                return !!outer && prop in outer;
            },
            get(obj, prop, receiver) {
                if (prop === "$refs") return st.refs;
                if (helperNames.has(prop) && prop !== "$fetching") return (st.helpers[prop] ??= helpers[prop].bind(null, st));
                track(prop);
                if (prop === "$fetching") return st.requests.size > 0;
                return prop in obj || !outer ? Reflect.get(obj, prop, receiver) : fromOuter(outer, prop);
            },
            set(obj, prop, val, receiver) {
                if (!(prop in obj) && outer && prop in outer) return Reflect.set(outer, prop, val);
                const found = descriptorOf(obj, prop);
                if (found && "value" in found) {
                    if (!found.writable) constant(prop);
                    if (val !== Object(val) && Object.is(obj[prop], val)) return true;
                }
                if (!Reflect.set(obj, prop, val, receiver)) return false;
                trigger([prop], prop);
                return true;
            },
        });
        scopes.set(st.scope, st);
        return st.scope;
    };

    const hasName = (raw, name) => {
        for (let o = raw; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) if (Object.hasOwn(o, name)) return true;
        return false;
    };

    const giveName = (scope, key, value) => {
        const { raw, trigger } = internalsOf(scope);
        define(raw, key, value);
        trigger([key], key);
    };

    const makeScope = (el) => {
        const outer = scopeOf(el.parentElement);
        const base = baseOf(el, outer, constantsOf(el));
        if (base === failed) return void (recordOf(el).broken = true);
        const scope = (recordOf(el).scope = reactive(base, outer, el));
        const lets = [...el.attributes].flatMap(({ name, value }) => {
            const key = name.match(/^n-let-(.+)$/)?.[1];
            return key && !reserved(key, el) ? [{ key, name, value, taken: hasName(base, key) }] : [];
        });
        lets.forEach(({ key, name, value, taken }) => {
            if (taken) return error("data-* or n-scope already gave the scope this name:", key, el);
            const result = value.trim() ? runWithEl(el, () => evaluate(value, scope, scope, el, name)) : undefined;
            if (result !== failed) giveName(scope, key, result);
        });
    };

    const makeScopes = (el) => {
        if (stateOf(el).broken || el.hasAttribute("n-ignore")) return;
        if (el.hasAttribute("n-scope") && !stateOf(el).scope) makeScope(el);
        if (stateOf(el).broken) return;
        for (const child of [...el.children]) if (child.parentElement === el) makeScopes(child);
    };

    const isField = (el) => /^(SELECT|TEXTAREA)$/.test(el.tagName) || (el.tagName === "INPUT" && !/^(submit|image|button|reset)$/.test(el.type));

    document.addEventListener("reset", (e) => setTimeout(() => [...(e.target.elements ?? [])].forEach((el) => stateOf(el).field?.set())), true);

    const sameValue = (had, now) => {
        if (had === now) return true;
        if (Array.isArray(now)) return Array.isArray(had) && had.length === now.length && had.every((item, i) => String(item) === String(now[i]));
        const empty = (v) => v == null || v === "";
        if (empty(had) && empty(now)) return true;
        return now !== Object(now) && had !== Object(had) && String(had) === String(now);
    };

    const fieldOf = (el, scope) => {
        const { raw, fields } = internalsOf(scope);
        const { name, type, form } = el;
        const listed = type === "checkbox" && el.hasAttribute("value");
        const fresh = !fields.has(name);
        const members = fields.get(name) ?? new Set();
        members.forEach((member) => member.isConnected || members.delete(member));
        const [other] = members;
        if (other && !(other.type === type && other.form === form && (type === "radio" || (listed && other.hasAttribute("value")))))
            return error("another field of the scope has this name:", name, el);
        if (fresh && hasName(raw, name)) return error("this field's name is already a name of the scope:", name, el);
        fields.set(name, members.add(el));

        const checked = () => [...members].filter((member) => member.isConnected && member.checked);
        const read = {
            radio: () => checked().find((member) => member.form === el.form)?.value,
            checkbox: () => (listed ? checked().map((member) => member.value) : el.checked),
            file: () => el.files,
            number: () => (el.value === "" ? undefined : +el.value),
            range: () => +el.value,
            "select-multiple": () => [...el.options].filter((option) => option.selected).map((option) => option.value),
        }[type] ?? (() => el.value);
        const live = () => members.has(el);
        const set = () => live() && (scope[name] = read());
        recordOf(el).field = {
            set,
            read: () => (live() ? read() : undefined),
            reread: () => live() && !sameValue(raw[name], read()) && set(),
        };

        el.addEventListener("input", set);
        el.addEventListener("change", set);
        onDrop(el, () => {
            el.removeEventListener("input", set);
            el.removeEventListener("change", set);
            members.delete(el);
        });
        return () => (fresh ? giveName(scope, name, read()) : set());
    };

    const propOf = (obj, name) => {
        for (let o = obj; o; o = Object.getPrototypeOf(o))
            for (const key of Object.getOwnPropertyNames(o)) if (key.toLowerCase() === name) return key;
    };

    const writable = (obj, key) => {
        const found = descriptorOf(obj, key);
        return !found || !!(found.set || found.writable);
    };

    const unset = (value) => value == null || value === false;

    const keyedWriters = {
        __proto__: null,
        class: (el, sub, value) => el.classList.toggle(sub, !!value),
        style: (el, sub, value) => (unset(value) ? el.style.removeProperty(sub) : el.style.setProperty(sub, value)),
        dataset: (el, sub, value) => (unset(value) ? el.removeAttribute("data-" + sub) : el.setAttribute("data-" + sub, value)),
    };

    const classesOf = (v) =>
        (typeof v === "string" ? [v] : Array.isArray(v) ? v.filter(Boolean).map(String) : Object.keys(v ?? {}).filter((name) => v[name]))
            .flatMap((names) => names.split(/\s+/))
            .filter(Boolean);

    const writerOf = (el, main, sub) => {
        if (sub && main in keyedWriters) return (value) => keyedWriters[main](el, sub, value);
        if (sub) return (value) => (el[main][sub] = value);
        if (main === "class")
            return (value) => {
                const record = recordOf(el);
                const added = record.classes ?? new Set();
                const next = new Set(classesOf(value));
                added.forEach((name) => next.has(name) || el.classList.remove(name));
                record.classes = new Set([...next].filter((name) => added.has(name) || !el.classList.contains(name)));
                next.forEach((name) => el.classList.add(name));
            };
        let textual = false;
        try {
            textual = /^inner(html|text)$/i.test(main) || typeof el[main] === "string";
        } catch {}
        return (value) => (el[main] = value === undefined && textual ? "" : value);
    };

    const listen = (el, key, fn, scope, name) => {
        const [type, ...mods] = key.split(".");
        const unknown = mods.filter((mod) => !/^(prevent|stop|once|window|debounce\d+)$/.test(mod));
        if (unknown.length) warn("unknown modifiers:", unknown, el);
        const delay = +mods.find((mod) => mod.startsWith("debounce"))?.slice(8);
        const handle = (e) => fn(e).catch(failedToRun(fn, el, name));

        const listener = (e) => runWithEl(el, () => {
            if (mods.includes("prevent")) e.preventDefault();
            if (mods.includes("stop")) e.stopPropagation();
            if (delay) scope.$debounce(() => handle(e), delay);
            else handle(e);
        }, null, name);

        const target = mods.includes("window") ? window : el;
        target.addEventListener(type, listener, { once: mods.includes("once") });
        onDrop(el, () => target.removeEventListener(type, listener));
    };

    const bindProp = (el, main, sub, fn, name) => {
        const set = writerOf(el, main, sub);
        const fail = failedToRun(fn, el, name);
        const write = (value) => {
            const fieldEl = stateOf(el).field ? el : el.closest("select");
            const { field } = stateOf(fieldEl);
            const before = field?.read();
            if (fieldEl === el && main === "value" && !sub && sameValue(before, value)) return;
            set(value);
            if (field && !sameValue(before, field.read())) field.reread();
        };
        let latest = 0;
        const run = watch(() => {
            const value = fn();
            const mine = ++latest;
            if (typeof value?.then !== "function") return write(value);
            new NativePromise((resolve, reject) => value.then(resolve, reject))
                .then((resolved) => mine === latest && !run.gone && runWithEl(el, () => write(resolved), run))
                .catch((err) => mine === latest && !run.gone && fail(err));
        }, el, /^class(name|list)?$/i.test(main) ? "class" : main, name);
    };

    const bindingOf = (el, name, value) => {
        const [, kind, rest] = name.match(/^n-(bind|on|let)-(.+)$/) || [];
        if (kind === "let") return void (el.hasAttribute("n-scope") || error("n-let-* needs n-scope on its element:", el));
        if (kind === "on") {
            if (/^\s*(async\s+)?(\([^)]*\)|[\w$]+)\s*=>/.test(value)) warn("n-on-* runs statements, and this only makes a function:", name, el);
            return { name, source: `async (e) => {${value}\n}`, start: (fn, scope) => listen(el, rest, fn, scope, name) };
        }
        if (!kind) return;

        const [first, ...subs] = rest.split(".");
        const sub = subs.join(".");
        const main = first === "class" ? first : propOf(el, first);
        if (/^outer(html|text)$/i.test(main ?? "")) return error("cannot write:", name, el);
        const keyed = !!main && main in keyedWriters;
        const inner = !sub || keyed ? sub : propOf(el[main], sub);
        if (!main || inner === undefined) return error("no such property:", name, el);

        if (main === "style" && sub && !sub.startsWith("--") && !(sub in el.style) && !(camelCase(sub) in el.style))
            warn("the style has no such property:", name, el);
        if (!(sub && keyed) && !(sub ? writable(el[main], inner) : writable(el, main))) return error("cannot write:", name, el);

        const body = value.replace(/[\s;]+$/, "");
        const empty = !body.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "").trim();
        return {
            name,
            source: `() => (${empty ? "undefined" : body}\n)`,
            written: main === "dataset" && camelCase(inner),
            start: (fn) => bindProp(el, main, inner, fn, name),
        };
    };

    const setUp = (roots) => {
        roots.forEach((root) => leftAlone(root) || makeScopes(root));
        const each = (selector) => roots.flatMap((root) => queryAttr(root, selector));

        each("[n-ref]").forEach((el) => {
            const scope = scopeOf(el.parentElement) ?? scopeOf(el);
            if (!scope) return error("n-ref needs a scope:", el);
            const { refs } = internalsOf(scope);
            const name = el.getAttribute("n-ref");
            if (refs[name] === el) return;
            refs[name] = el;
            onDrop(el, () => refs[name] === el && delete refs[name]);
        });

        each("[n-form]").forEach((form) => scopeOf(form) || error("n-form needs a scope:", form));

        each("[name]")
            .filter(isField)
            .flatMap((el) => {
                const scope = scopeOf(el.closest("[n-form]"));
                return !scope || stateOf(el).field || reserved(el.name, el) ? [] : (fieldOf(el, scope) ?? []);
            })
            .forEach((start) => start());

        each("*").forEach((el) => {
            if (stateOf(el).bound) return void (stateOf(el).initDue && batch.inits.push(el));
            const bindings = [...el.attributes].flatMap(({ name, value }) => bindingOf(el, name, value) ?? []);
            if (!bindings.length) return;
            Object.assign(recordOf(el), { bound: true, initDue: true });

            const scope = scopeOf(el) ?? (recordOf(el).own ??= reactive({}, undefined, el));
            const elementNames = stateOf(el).scope ? noNames : namesOf(el, bindings.map(({ written }) => written));
            for (const { name, source, start } of bindings) {
                const fn = evaluate(source, scope, scope, el, name, true, elementNames);
                if (fn !== failed) start(fn, scope);
            }
            batch.inits.push(el);
        });
    };

    const isElement = (name, el) => el?.nodeType === 1 || void error(`nagi.${name} needs an element:`, el);

    window.nagi = Object.freeze({
        init: (el) => {
            if (!isElement("init", el)) return;
            if (el.getRootNode({ composed: true }) !== document) return error("nagi.init needs an element in the page:", el);
            if (batch?.roots.some((root) => root.contains(el) || el.contains(root))) return error("nagi.init cannot run while Nagi sets up the element:", el);
            init([el]);
        },
        destroy: (el) => void (isElement("destroy", el) && drop(el)),
        scope: (el) => (isElement("scope", el) ? scopeOf(el) : undefined),
    });

    document.addEventListener("DOMContentLoaded", () => init([document.body]));
})();
