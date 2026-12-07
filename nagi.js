// Nagi v0.9.0
// Forked from Nomini (https://github.com/nonnorm/nomini)
// Inspired by aidenybai/dababy
// Copyright (c) 2025 nonnorm
// Copyright (c) 2026 Akira Tempaku
// Licensed under the MIT License.

(() => {
    let current = { el: null, run: null, site: null };

    const within = (context, fn) => {
        const prev = current;
        current = context;
        try {
            return fn();
        } finally {
            current = prev;
        }
    };

    const runWithEl = (el, fn, run = null, site = null) => within({ el, run, site, gen: el ? genOf(el) : undefined }, fn);

    // Utility functions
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
            console.error("[Nagi] failed to evaluate:", expression, "\n", err, "in", el ?? "the page", ...(name ? [name] : []));
            return failed;
        }
    };

    const records = new WeakMap();
    const recordOf = (el) => records.get(el) ?? records.set(el, { gen: 0 }).get(el);
    const stateOf = (el) => records.get(el) ?? {};
    const genOf = (el) => stateOf(el).gen ?? 0;

    const leftAlone = (el) => {
        for (; el; el = el.parentElement) if (stateOf(el).broken || el.hasAttribute("n-ignore")) return true;
        return false;
    };

    const queryAttr = (el, selector) => {
        const elMatch = el.matches(selector) ? [el] : [];
        return [...elMatch, ...el.querySelectorAll(selector)].filter((val) => !leftAlone(val));
    };

    const closestScope = (el) => {
        for (; el; el = el.parentElement) if (stateOf(el).proxy) return el;
    };

    const getClosestProxy = (el) => stateOf(closestScope(el)).proxy ?? (recordOf(el).own ??= reactive({}, undefined, el));

    const scopes = new WeakMap();
    const internalsOf = (scope) => scopes.get(scope);

    const hostOf = (scope) => current.el ?? internalsOf(scope).el;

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

    const refsOwn = new WeakMap();
    const refKeys = Symbol();

    const refsOf = (outerRefs) => {
        const own = Object.create(outerRefs ?? Object.prototype);
        const { track, trigger } = tracker();
        const refs = new Proxy(own, {
            get: (target, name) => {
                track(name);
                return Reflect.get(target, name);
            },
            has: (target, name) => {
                track(name);
                return Reflect.has(target, name);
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
        refsOwn.set(refs, own);
        return refs;
    };

    const outdated = (el, gen) => gen !== undefined && genOf(el) !== gen;

    const cannotStart = (scope) => outdated(current.el, current.gen) || outdated(internalsOf(scope).el, internalsOf(scope).gen);

    const layerOf = (data, el, site) => {
        const helpers = internalsOf(data)?.helpers;
        const gen = genOf(el);
        const made = Object.create(null);
        return new Proxy(made, {
            has: (_, name) => name === "$el" || (!!helpers && helperNames.has(name)),
            get: (_, name) => {
                if (name === "$el") return el;
                if (!helpers || !helperNames.has(name)) return undefined;
                if (!site || !Object.hasOwn(helpers, name)) return data[name];
                return (made[name] ||= (...args) => within({ ...current, el, site, gen }, () => helpers[name](...args)));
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
        stateOf(run.owner).runs?.delete(run);
        unlink(run);
    };

    let runCount = 0;
    const NativePromise = (async () => {})().constructor;

    const runPlace = (run) => ["in", run.owner ?? "the page", run.label ?? "$watch"];

    const watch = (fn, el = current.el, owner = el, attr, label) => {
        if (outdated(current.el, current.gen)) return Object.assign(() => {}, { gone: true, deps: new Set(), children: [] });
        const run = (cause) => {
            if (run.gone || run === current.run) return;
            if (run.active) {
                run.dirty = true;
                if (cause !== undefined) run.cause = cause;
                return;
            }
            run.active = true;
            try {
                for (let i = 0; i < 100 && !run.gone && (i === 0 || run.dirty); i++) {
                    run.dirty = false;
                    unlink(run);
                    try {
                        const value = runWithEl(el, fn, run);
                        if (value instanceof NativePromise) value.catch((err) => run.gone || console.error("[Nagi] failed to run:", fn, "\n", err, ...runPlace(run)));
                    } catch (err) {
                        console.error("[Nagi] failed to run:", fn, "\n", err, ...runPlace(run));
                    }
                }
                if (run.gone) unlink(run);
                else if (run.dirty) {
                    console.error("[Nagi] stopped running after 100 times:", fn, ...runPlace(run), "kept changing:", run.cause ?? "a name it read");
                    kill(run);
                }
            } finally {
                run.active = false;
            }
        };
        Object.assign(run, { owner, attr, label, deps: new Set(), children: [] });
        owner && (recordOf(owner).runs ||= new Set()).add(run);
        run.key = current.run ? `${current.run.key}.${current.run.children.length}` : `run${++runCount}`;
        current.run?.children.push(run);
        run();
        return run;
    };

    const helperNames = new Set(["$fetching", "$refs", "$get", "$post", "$put", "$patch", "$delete", "$fetch", "$submit", "$abort", "$watch", "$dispatch", "$debounce", "$persist"]);

    const setFetching = (st, value) => {
        if (st.fetching === value) return;
        st.fetching = value;
        st.trigger(["$fetching"], "$fetching");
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
            if (entries.some(([, value]) => typeof value !== "string")) console.warn("[Nagi] files are not sent with", method, url);
            url = withQuery(url, String(new URLSearchParams(entries.filter(([, value]) => typeof value === "string"))));
        } else fetchInit.body = body;
        const reading = /^(GET|HEAD|OPTIONS)$/.test(method);
        const write = !reading && `${method} ${url} ${fetchInit.body ? new URLSearchParams(sentOf(entries)) : ""}`;
        return { url, fetchInit, reading, write };
    };

    const readResponse = async (res, signal, report) => {
        const redirect = res.headers.get("n-redirect");
        if (redirect) {
            res.body?.cancel();
            if (!signal.aborted && report("fetchredirect", { url: redirect }, true)) location.assign(redirect);
            return null;
        }
        const text = await readText(res.body);
        return signal.aborted ? null : text;
    };

    const applyResponse = (res, text, url) => {
        const swapped = res.ok || fragmentsOf(text).some((child) => child.id && document.getElementById(child.id));
        const replace = res.headers.get("n-replace-url");
        if (replace) {
            try {
                history.replaceState(history.state, "", replace);
            } catch (err) {
                console.warn("[Nagi] cannot replace the URL with", replace, err);
            }
        }
        const applied = swapped ? swap(text) : 0;
        if (!res.ok) throw Object.assign(new Error(`${res.status} ${res.statusText}`), { status: res.status, text, swapped });
        return { url, status: res.status, swapped: applied > 0 };
    };

    const startRequest = (st, el, controller, made, deduped, stale) => {
        if (!stale) {
            stopScope(st);
            if (made.reading) st.read = controller;
            if (made.reading && el) recordOf(el).read = controller;
        }
        if (deduped) st.writing.add(deduped);
        st.controllers.add(controller);
        st.pending++;
        setFetching(st, true);
    };

    const finishRequest = (st, el, controller, deduped) => {
        st.controllers.delete(controller);
        if (st.read === controller) st.read = null;
        if (stateOf(el).read === controller) recordOf(el).read = null;
        if (deduped) st.writing.delete(deduped);
        if (!--st.pending) setFetching(st, false);
    };

    const request = (scope, st, url, method, data, options) => {
        options ??= {};
        const el = hostOf(scope);
        const stale = cannotStart(scope);
        const gen = genOf(el);
        const report = (name, detail, cancelable = false) =>
            dispatch(!stale && el?.isConnected && genOf(el) === gen ? el : document, name, { detail, cancelable });

        method = (method || "GET").toUpperCase();
        const made = requestOf(String(url), method, data, el);
        url = made.url;
        const deduped = options.dedupe !== false && made.write;
        if (deduped && st.writing.has(deduped)) return void report("fetchskip", { method, url });

        const controller = new AbortController();
        const { signal } = controller;
        startRequest(st, el, controller, made, deduped, stale);

        let timedOut = false;
        let received = false;
        let done = null;
        const { timeout } = options;
        const timer = Number.isFinite(timeout) && timeout > 0 && setTimeout(() => {
            timedOut = true;
            controller.abort();
        }, Math.min(timeout, 2147483647));

        fetch(url, { ...made.fetchInit, signal })
            .then(async (res) => {
                const text = await readResponse(res, signal, report);
                if (text === null) return;
                received = true;
                done = applyResponse(res, text, url);
            })
            .catch((err) => {
                if (timedOut) err = new DOMException("The request timed out.", "TimeoutError");
                else if (signal.aborted && !received) return;
                report("fetcherr", { err, url, status: err?.status, text: err?.text, swapped: !!err?.swapped });
            })
            .finally(() => {
                clearTimeout(timer);
                finishRequest(st, el, controller, deduped);
                if (done) report("fetchdone", done);
            });
    };

    const helpersFor = (scope, st) => {
        const send = (method) => (url, data, options) => request(scope, st, url, method, data, options);
        return {
            $get: send("GET"),
            $post: send("POST"),
            $put: send("PUT"),
            $patch: send("PATCH"),
            $delete: send("DELETE"),
            $fetch: (url, method, data, options) => request(scope, st, url, method, data, options),
            $submit(data, options) {
                const to = submitted(data);
                if (to) request(scope, st, to.url, to.method, data, options);
            },
            $abort() {
                st.controllers.forEach((controller) => controller.abort());
                stopScope(st);
            },
            $watch(fn) {
                if (!cannotStart(scope)) watch(fn, hostOf(scope));
            },
            $dispatch(evt, detail, opts) {
                dispatch(hostOf(scope) ?? document, evt, { detail, ...opts });
            },
            $debounce(fn, ms, options) {
                const { key: given, abortable = false } = typeof options === "object" && options ? options : { abortable: !!options };
                const el = hostOf(scope);
                const signal = abortable && st.abort.signal;
                if (cannotStart(scope)) return;
                const timers = (recordOf(el ?? document).timers ||= new Map());
                const site = current.run?.key ?? current.site ?? "";
                const key = given !== undefined ? given : `\0${site}`;
                clearTimeout(timers.get(key));
                timers.set(key, setTimeout(() => {
                    timers.delete(key);
                    if (!signal?.aborted) runWithEl(el, fn, null, site);
                }, ms));
            },
            $persist(prop, key) {
                const el = hostOf(scope);
                if (cannotStart(scope)) return;
                key = key || `_nagiProp-${prop}`;
                const warned = new Set();
                const warn = (doing, err) => {
                    if (!warned.has(doing)) console.warn(`[Nagi] cannot ${doing} the stored value of`, prop, "\n", err);
                    warned.add(doing);
                };

                let stored;
                try {
                    const text = localStorage.getItem(key);
                    if (text) stored = { value: JSON.parse(text) };
                } catch (err) {
                    warn("read", err);
                }
                if (stored) scope[prop] = stored.value;

                watch(() => {
                    const value = scope[prop];
                    try {
                        const text = JSON.stringify(value);
                        if (text === undefined) localStorage.removeItem(key);
                        else localStorage.setItem(key, text);
                    } catch (err) {
                        warn("save", err);
                        try {
                            localStorage.removeItem(key);
                        } catch {}
                    }
                }, el, el, undefined, "$persist");
            },
        };
    };

    const fileIds = new WeakMap();
    let fileCount = 0;
    const fileIdOf = (file) => {
        if (!fileIds.has(file)) fileIds.set(file, ++fileCount);
        return fileIds.get(file);
    };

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
            console.warn("[Nagi] no form to send for:", data);
            return new URLSearchParams();
        }
        const { form, submitter, button } = found;
        const body = new FormData(form, submitter || undefined);
        if (button?.name && button !== submitter) body.append(button.name, button.value);
        return body;
    };

    const submitted = (data) => {
        const found = formOf(data);
        if (!found) return void console.warn("[Nagi] no form to submit for:", data);
        const { form } = found;
        const sender = found.submitter ?? found.button;
        const attribute = (own, name) => (sender?.hasAttribute(own) ? sender.getAttribute(own) : form.getAttribute(name)) ?? "";
        const asked = attribute("formmethod", "method").trim().toLowerCase();
        if (asked === "dialog") return void console.warn("[Nagi] a form whose method is dialog sends no request:", form);
        const method = asked === "post" ? "POST" : "GET";
        const url = new URL(attribute("formaction", "action").trim() || document.URL, document.baseURI);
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
                    if (isBlob(item)) return [[key, item]];
                    const text = textOf(item);
                    if (text !== undefined) return [[key, text]];
                    console.warn("[Nagi] cannot send:", key, item);
                    return [];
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
        if (isListOf(data, "append")) return data;
        return objectBody(data);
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

    const drop = (el) => {
        [el, ...el.querySelectorAll("*")].forEach((node) => stateOf(node).bound && !stateOf(node).initDue && dispatch(node, "destroy", { bubbles: false }));
        [el, ...el.querySelectorAll("*")].forEach((node) => {
            const record = stateOf(node);
            const st = internalsOf(record.proxy ?? record.own);
            if (st) stopScope(st);
            record.read?.abort();
            record.runs?.forEach(kill);
            record.cleanup?.forEach((clean) => clean());
            record.timers?.forEach(clearTimeout);
            records.set(node, { gen: genOf(node) + 1, refScope: record.refScope });
        });
        [el, ...el.querySelectorAll("[n-ref]")].forEach((node) => {
            const scopeEl = stateOf(node).refScope;
            const refs = internalsOf(stateOf(scopeEl).proxy)?.refs;
            const own = refsOwn.get(refs);
            const name = node.getAttribute("n-ref");
            stateOf(node).refScope = null;
            if (own && Object.hasOwn(own, name) && own[name] === node) delete refs[name];
        });
    };

    const initAll = (nodes) => initRoots(nodes.filter((node) => node.nodeType === 1));

    const swap = (text) => {
        const morphed = [];
        try {
            return batched(() => swapAll(text, morphed));
        } finally {
            settle(putOld(morphed));
        }
    };

    const swapAll = (text, morphed) => {
        let applied = 0;
        for (const fragment of fragmentsOf(text)) {
            const strategy = fragment.getAttribute("n-swap") || "outer";
            const target = fragment.id && document.getElementById(fragment.id);
            if (!fragment.id) { console.warn("[Nagi] a fragment of the response has no id:", fragment); continue; }
            if (!target) { console.warn(`[Nagi] no element on the page for #${fragment.id}:`, fragment); continue; }
            if (!/^(inner|outer|before|after|prepend|append)$/.test(strategy)) { console.error("[Nagi] invalid n-swap:", strategy, fragment); continue; }

            const kids = [...fragment.childNodes];

            const morphs = strategy === "outer" ? cssMorph([fragment], [target, ...target.querySelectorAll("[id]")], morphed)
                : strategy === "inner" ? cssMorph(kids.filter((kid) => kid.nodeType === 1), [...target.querySelectorAll("[id]")], morphed)
                : [];

            applied++;
            if (strategy === "inner") {
                [...target.children].forEach(drop);
                target.replaceChildren(...kids);
                initAll([...target.childNodes]);
            } else if (strategy === "outer") {
                drop(target);
                target.replaceWith(fragment);
                init(fragment);
            } else {
                target[strategy](...kids);
                initAll(kids);
            }
            morphed.push(...morphs);
        }
        return applied;
    };

    const attributesToSettle = ["style", "class", "height", "width"];

    const readSettled = (el) => attributesToSettle.map((attr) => [attr, el.getAttribute(attr)]);

    const unbound = (el, value) => {
        const bound = new Set([...(stateOf(el).classes?.values() ?? [])].flatMap((names) => [...names]));
        return value && (classesOf(value).filter((name) => name && !bound.has(name)).join(" ") || null);
    };

    const putSettled = (el, values) =>
        values.forEach(([attr, value]) => (value != null ? el.setAttribute(attr, value) : el.removeAttribute(attr)));

    const cssMorph = (roots, removed, earlier) => {
        const byId = new Map();
        removed.forEach((el) => el.id && !byId.has(el.id) && byId.set(el.id, el));
        const looks = new Map(earlier);
        return roots.flatMap((root) =>
            queryAttr(root, "[id]").flatMap((newEl) => {
                const oldEl = byId.get(newEl.id);
                return oldEl && oldEl.tagName === newEl.tagName ? [[newEl, looks.get(oldEl) ?? readSettled(oldEl)]] : [];
            }),
        );
    };

    const putOld = (morphs) =>
        morphs.flatMap(([newEl, oldValues]) => {
            if (!newEl.isConnected) return [];
            const settled = readSettled(newEl);
            if (settled.every(([, value], i) => value === oldValues[i][1])) return [];
            putSettled(newEl, oldValues);
            settled[1][1] = unbound(newEl, settled[1][1]);
            return [[newEl, settled]];
        });

    const settle = (moving) => {
        if (!moving.length) return;
        void document.documentElement.offsetWidth;
        requestAnimationFrame(() =>
            moving.forEach(([newEl, settled]) => {
                putSettled(newEl, settled);
                [...(stateOf(newEl).runs ?? [])].filter((run) => attributesToSettle.includes(run.attr)).forEach((run) => run());
            }),
        );
    };

    const reserved = (key, el) => {
        if (!key.startsWith("$") && key !== "__proto__") return false;
        console.error("[Nagi] this name is Nagi's own:", key, el);
        return true;
    };

    const boundFns = new WeakMap();
    const boundTo = (outer, fn) => {
        const fns = boundFns.get(outer) ?? boundFns.set(outer, new WeakMap()).get(outer);
        if (!fns.has(fn))
            fns.set(fn, new Proxy(fn, { apply: (target, _, args) => Reflect.apply(target, outer, args) }));
        return fns.get(fn);
    };

    const withNames = (constants, outer, fn) => {
        let open = true;
        const names = new Proxy(Object.create(null), {
            has: (_, name) => open && typeof name === "string" && (Object.hasOwn(constants, name) || (!!outer && name in outer)),
            get: (_, name) => {
                if (Object.hasOwn(constants, name)) return constants[name];
                const value = outer?.[name];
                return typeof value === "function" ? boundTo(outer, value) : value;
            },
        });
        try {
            return fn(names);
        } finally {
            open = false;
        }
    };

    const constantsOf = (el) => Object.fromEntries(Object.entries(el.dataset).filter(([key]) => !reserved(key, el)));

    const camelCase = (name) => name.replace(/-(\w)/g, (_, c) => c.toUpperCase());

    const constantsOfElement = (el, written) => {
        const constants = Object.assign(Object.create(null), constantsOf(el));
        written.forEach((key) => delete constants[key]);
        return new Proxy(constants, {
            set: (_, key) => {
                throw new TypeError(`[Nagi] cannot assign to a constant: ${String(key)}`);
            },
        });
    };

    const baseOf = (dataEl, outer, constants) => {
        const base = dataEl.getAttribute("n-scope")?.trim();
        const made = base ? runWithEl(dataEl, () => withNames(constants, outer, (names) => evaluate(base, names, Object.freeze({}), dataEl, "n-scope"))) : {};
        try {
            if (made !== null && typeof made === "object" && typeof made.then !== "function") {
                const descriptors = Object.getOwnPropertyDescriptors(made);
                Object.keys(descriptors).forEach((key) => {
                    if (reserved(key, dataEl)) delete descriptors[key];
                    else if (Object.hasOwn(constants, key)) {
                        console.error("[Nagi] a data-* of the element already gave the scope this name:", key, dataEl);
                        delete descriptors[key];
                    }
                });
                Object.values(descriptors).forEach((d) => {
                    d.configurable = true;
                    if ("value" in d) d.writable = true;
                });
                Object.entries(constants).forEach(([key, value]) => (descriptors[key] = { value, writable: false, enumerable: false, configurable: true }));
                return Object.create(Object.getPrototypeOf(made), descriptors);
            }
            if (made !== failed) console.error("[Nagi] n-scope must give an object, so Nagi leaves the element alone:", base, dataEl);
        } catch (err) {
            console.error("[Nagi] failed to read the object of n-scope, so Nagi leaves the element alone:", base, dataEl, "\n", err);
        }
        return failed;
    };

    const reactive = (raw, outer, el) => {
        const { track, trigger } = tracker();
        const st = { el, gen: genOf(el), raw, trigger, fetching: false, pending: 0, writing: new Set(), controllers: new Set(), read: null, abort: new AbortController() };
        const fromOuter = (obj, prop) => !(prop in obj) && !!outer && prop in outer;

        const proxy = new Proxy(raw, {
            has(obj, prop) {
                if (helperNames.has(prop)) return false;
                if (prop in obj) return true;
                track(prop);
                return !!outer && prop in outer;
            },
            get(obj, prop, receiver) {
                if (helperNames.has(prop)) {
                    if (prop === "$fetching") track(prop);
                    return prop === "$fetching" ? st.fetching : prop === "$refs" ? st.refs : st.helpers[prop];
                }
                track(prop);
                if (fromOuter(obj, prop)) {
                    const value = outer[prop];
                    return typeof value === "function" ? boundTo(outer, value) : value;
                }
                if (current.run && outer && !(prop in obj)) outer[prop];
                return Reflect.get(obj, prop, receiver);
            },
            set(obj, prop, val, receiver) {
                if (fromOuter(obj, prop)) return Reflect.set(outer, prop, val);
                const found = descriptorOf(obj, prop);
                if (found && "value" in found && !found.writable) throw new TypeError(`[Nagi] cannot assign to a constant: ${String(prop)}`);
                if (found && "value" in found && val !== Object(val) && Object.is(obj[prop], val)) return true;
                if (!Reflect.set(obj, prop, val, receiver)) return false;
                trigger([prop], prop);
                return true;
            },
        });
        st.refs = refsOf(outer && internalsOf(outer).refs);
        st.helpers = helpersFor(proxy, st);
        scopes.set(proxy, st);
        return proxy;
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

    const makeScope = (dataEl) => {
        if (stateOf(dataEl).proxy) return;
        const attrs = [...dataEl.attributes];
        if (!dataEl.hasAttribute("n-scope")) {
            if (attrs.some(({ name }) => name.startsWith("n-let-"))) console.error("[Nagi] n-let-* needs n-scope on its element:", dataEl);
            return;
        }

        const outer = stateOf(closestScope(dataEl.parentElement)).proxy;
        const base = baseOf(dataEl, outer, constantsOf(dataEl));
        if (base === failed) {
            recordOf(dataEl).broken = true;
            return;
        }
        const proxyData = reactive(base, outer, dataEl);

        recordOf(dataEl).proxy = proxyData;

        const lets = attrs.flatMap(({ name, value }) => {
            const key = name.match(/^n-let-(.+)$/)?.[1];
            return key && !reserved(key, dataEl) ? [{ key, name, value, taken: hasName(base, key) }] : [];
        });
        lets.forEach(({ key, name, value, taken }) => {
            if (taken) return void console.error("[Nagi] data-* or n-scope already gave the scope this name:", key, dataEl);
            const result = value.trim() ? runWithEl(dataEl, () => evaluate(value, proxyData, proxyData, dataEl, name)) : undefined;
            if (result !== failed) giveName(proxyData, key, result);
        });
    };

    const formScope = (el) => closestScope(el.closest("[n-form]"));

    const isField = (el) => /^(SELECT|TEXTAREA)$/.test(el.tagName) || (el.tagName === "INPUT" && !/^(submit|image|button|reset)$/.test(el.type));

    const formFields = new Set();
    document.addEventListener("reset", (e) =>
        setTimeout(() =>
            formFields.forEach((field) => {
                if (!field.inputEl.isConnected) formFields.delete(field);
                else if (field.inputEl.form === e.target) field.setVal();
            }),
        ), true);

    const sameValue = (had, now) => {
        if (had === now) return true;
        if (Array.isArray(now)) return Array.isArray(had) && had.length === now.length && had.every((item, i) => String(item) === String(now[i]));
        const empty = (v) => v == null || v === "";
        if (empty(had) && empty(now)) return true;
        return now !== Object(now) && had !== Object(had) && String(had) === String(now);
    };

    const fieldOf = (inputEl, scopeEl) => {
        const proxyData = stateOf(scopeEl).proxy;
        const rawData = internalsOf(proxyData).raw;
        const { name, type, form } = inputEl;
        const listed = type === "checkbox" && inputEl.hasAttribute("value");
        const owned = (recordOf(scopeEl).fields ||= new Map());
        let group = owned.get(name);
        const fresh = !group;
        group?.members.forEach((el) => el.isConnected || group.members.delete(el));
        if (group?.members.size && !((type === "radio" || (listed && group.listed)) && group.type === type && group.form === form))
            return void console.error("[Nagi] another field of the scope has this name:", name, inputEl);
        if (!group) {
            if (hasName(rawData, name)) return void console.error("[Nagi] this field's name is already a name of the scope:", name, inputEl);
            owned.set(name, (group = { members: new Set() }));
        }
        Object.assign(group, { type, form, listed });
        group.members.add(inputEl);

        const read = {
            radio: () => [...group.members].find((el) => el.isConnected && el.form === inputEl.form && el.checked)?.value,
            checkbox: () => (listed ? [...group.members].filter((el) => el.isConnected && el.checked).map((el) => el.value) : inputEl.checked),
            file: () => inputEl.files,
            number: () => (inputEl.value === "" ? undefined : +inputEl.value),
            range: () => +inputEl.value,
            "select-multiple": () => [...inputEl.options].filter((option) => option.selected).map((option) => option.value),
        }[type] ?? (() => inputEl.value);
        const setVal = () => {
            if (group.members.has(inputEl)) proxyData[name] = read();
        };
        const field = { inputEl, setVal };
        const record = recordOf(inputEl);
        record.fieldValue = () => (group.members.has(inputEl) ? read() : undefined);
        record.reread = () => {
            if (!group.members.has(inputEl)) return;
            const now = read();
            if (!sameValue(rawData[name], now)) proxyData[name] = now;
        };

        inputEl.addEventListener("input", setVal);
        inputEl.addEventListener("change", setVal);
        formFields.add(field);
        (record.cleanup ||= []).push(() => {
            inputEl.removeEventListener("input", setVal);
            inputEl.removeEventListener("change", setVal);
            record.reread = record.fieldValue = null;
            group.members.delete(inputEl);
            formFields.delete(field);
        });
        return () => (fresh ? giveName(proxyData, name, read()) : setVal());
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
        dataset: (el, sub, value) =>
            unset(value) ? el.removeAttribute("data-" + sub) : el.setAttribute("data-" + sub, value),
    };

    const sourceOf = (bindEl, name, value) => {
        const [, kind, rest] = name.match(/^n-(bind|on)-(.+)$/) || [];
        if (kind === "on") {
            if (/^\s*(async\s+)?(\([^)]*\)|[\w$]+)\s*=>/.test(value))
                console.warn("[Nagi] n-on-* runs statements, and this only makes a function:", name, bindEl);
            return { listens: true, key: rest, source: `async (e) => {${value}\n}` };
        }
        if (!kind) return;

        const [first, ...subs] = rest.split(".");
        const sub = subs.join(".");
        const main = first === "class" ? first : propOf(bindEl, first);
        if (/^outer(html|text)$/i.test(main ?? "")) return console.error("[Nagi] cannot write:", name, bindEl);
        const keyed = !!main && main in keyedWriters;
        const inner = !sub || keyed ? sub : propOf(bindEl[main], sub);
        if (!main || inner === undefined) return console.error("[Nagi] no such property:", name, bindEl);

        const camelSub = camelCase(sub);
        if (main === "style" && sub && !sub.startsWith("--") && !(sub in bindEl.style) && !(camelSub in bindEl.style))
            console.warn("[Nagi] the style has no such property:", name, bindEl);
        if (!(sub && keyed) && !(sub ? writable(bindEl[main], inner) : writable(bindEl, main)))
            return console.error("[Nagi] cannot write:", name, bindEl);

        const body = value.replace(/[\s;]+$/, "");
        const empty = !body.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "").trim();
        return { listens: false, key: main + (sub ? "." + inner : ""), source: `() => (${empty ? "undefined" : body}\n)` };
    };

    const classesOf = (v) =>
        typeof v === "string" ? v.split(/\s+/)
            : Array.isArray(v) ? v.filter(Boolean).flatMap((item) => String(item).split(/\s+/))
            : Object.keys(v ?? {}).filter((name) => v[name]).flatMap((name) => name.split(/\s+/));

    const writerOf = (bindEl, main, sub) => {
        if (sub && main in keyedWriters) return (value) => keyedWriters[main](bindEl, sub, value);
        if (sub) return (value) => (bindEl[main][sub] = value);
        if (main !== "class") {
            let textual = false;
            try {
                textual = /^inner(html|text)$/i.test(main) || typeof bindEl[main] === "string";
            } catch {}
            return (value) => (bindEl[main] = value === undefined && textual ? "" : value);
        }

        let added = new Set();
        const write = (value) => {
            const next = new Set(classesOf(value).filter(Boolean));
            const mine = new Set();
            added.forEach((name) => next.has(name) || bindEl.classList.remove(name));
            next.forEach((name) => {
                if (added.has(name) || !bindEl.classList.contains(name)) mine.add(name);
                bindEl.classList.add(name);
            });
            added = mine;
            (recordOf(bindEl).classes ??= new Map()).set(write, mine);
        };
        return write;
    };

    const handle = (val, e, place) => val(e)?.catch?.((err) => console.error("[Nagi] failed to run:", val, "\n", err, ...place));

    const listen = (bindEl, key, val, proxyData, name) => {
        const place = ["in", bindEl, name];
        const [eventName, ...mods] = key.split(".");
        const unknown = mods.filter((mod) => !/^(prevent|stop|once|window|debounce\d+)$/.test(mod));
        if (unknown.length) console.warn("[Nagi] unknown modifiers:", unknown, bindEl);

        const delay = +mods.find((mod) => mod.startsWith("debounce"))?.slice(8);

        const listener = (e) => runWithEl(bindEl, () => {
            if (mods.includes("prevent")) e.preventDefault();
            if (mods.includes("stop")) e.stopPropagation();

            if (delay) proxyData.$debounce(() => runWithEl(bindEl, () => handle(val, e, place), null, name), delay);
            else handle(val, e, place);
        }, null, name);

        const listenOn = mods.includes("window") ? window : bindEl;
        listenOn.addEventListener(eventName, listener, { once: mods.includes("once") });
        (recordOf(bindEl).cleanup ||= []).push(() => listenOn.removeEventListener(eventName, listener));
    };

    const bindProp = (bindEl, key, val, name) => {
        const [main, ...rest] = key.split(".");
        const writeOnly = writerOf(bindEl, main, rest.join("."));
        const fieldOfBind = () => (stateOf(bindEl).reread ? bindEl : bindEl.closest("select"));
        const write = (value, later) => {
            const field = fieldOfBind();
            const before = stateOf(field).fieldValue?.();
            if (main === "value" && !rest.length && field === bindEl && sameValue(before, value)) return;
            const reread = () => field && !sameValue(before, stateOf(field).fieldValue?.()) && stateOf(field).reread?.();
            if (!later) {
                writeOnly(value);
                return reread();
            }
            runWithEl(bindEl, () => writeOnly(value));
            runWithEl(bindEl, reread, run);
        };
        let latest = 0;
        const run = watch(() => {
            const value = val();
            const mine = ++latest;
            if (typeof value?.then !== "function") return write(value);
            new NativePromise((resolve, reject) => value.then(resolve, reject))
                .then((resolved) => mine === latest && !run?.gone && write(resolved, true))
                .catch((err) => mine === latest && !run?.gone && console.error("[Nagi] failed to run:", val, "\n", err, ...runPlace(run)));
        }, bindEl, bindEl, /^class(name|list)?$/i.test(main) ? "class" : main, name);
    };

    const init = (baseEl) => initRoots([baseEl]);

    const initRoots = (roots) => runWithEl(null, () => batched(() => setUp(roots), roots));

    const makeScopes = (dataEl) => {
        if (stateOf(dataEl).broken || dataEl.hasAttribute("n-ignore")) return;
        makeScope(dataEl);
        if (stateOf(dataEl).broken) return;
        for (const child of [...dataEl.children]) if (child.parentElement === dataEl) makeScopes(child);
    };

    const setUp = (roots) => {
        roots.forEach((root) => leftAlone(root) || makeScopes(root));
        const each = (selector) => roots.flatMap((root) => queryAttr(root, selector));

        each("[n-ref]").forEach((el) => {
            const scopeEl = stateOf(el).proxy ? (closestScope(el.parentElement) ?? el) : closestScope(el);
            if (!scopeEl) return console.error("[Nagi] n-ref needs a scope:", el);
            recordOf(el).refScope = scopeEl;
            internalsOf(stateOf(scopeEl).proxy).refs[el.getAttribute("n-ref")] = el;
        });

        each("[n-form]").forEach((form) => closestScope(form) || console.error("[Nagi] n-form needs a scope:", form));

        const starts = [];
        each("[name]").filter(isField).forEach((inputEl) => {
            const scopeEl = formScope(inputEl);
            if (stateOf(inputEl).field || !scopeEl || reserved(inputEl.name, inputEl)) return;
            const start = fieldOf(inputEl, scopeEl);
            recordOf(inputEl).field = !!start;
            if (start) starts.push(start);
        });
        starts.forEach((start) => start());

        each("*").forEach((bindEl) => {
            if (stateOf(bindEl).bound) return void (stateOf(bindEl).initDue && batch.inits.push(bindEl));
            const entries = [...bindEl.attributes].flatMap(({ name, value }) => {
                const found = sourceOf(bindEl, name, value);
                return found ? [{ ...found, name }] : [];
            });
            if (!entries.length) return;
            recordOf(bindEl).bound = true;

            const proxyData = getClosestProxy(bindEl);
            const written = entries.flatMap(({ key }) => (key.startsWith("dataset.") ? [camelCase(key.slice(8))] : []));
            const elementNames = stateOf(bindEl).proxy ? noNames : constantsOfElement(bindEl, written);
            const made = entries.flatMap((entry) => {
                const fn = evaluate(entry.source, proxyData, proxyData, bindEl, entry.name, true, elementNames);
                return fn === failed ? [] : [{ ...entry, fn }];
            });

            recordOf(bindEl).initDue = true;
            for (const { listens, key, fn, name } of made) {
                if (listens) listen(bindEl, key, fn, proxyData, name);
                else bindProp(bindEl, key, fn, name);
            }
            batch.inits.push(bindEl);
        });
    };

    const isElement = (name, el) => el?.nodeType === 1 || void console.error(`[Nagi] nagi.${name} needs an element:`, el);

    window.nagi = Object.freeze({
        init: (el) => {
            if (!isElement("init", el)) return;
            if (el.getRootNode({ composed: true }) !== document) return console.error("[Nagi] nagi.init needs an element in the page:", el);
            if (batch?.roots.some((root) => root.contains(el) || el.contains(root))) return console.error("[Nagi] nagi.init cannot run while Nagi sets up the element:", el);
            init(el);
        },
        destroy: (el) => void (isElement("destroy", el) && drop(el)),
        scope: (el) => (isElement("scope", el) ? stateOf(closestScope(el)).proxy : undefined),
    });

    document.addEventListener("DOMContentLoaded", () => init(document.body));
})();
