import { describe, expect, it } from "vitest";
import { mount } from "./helpers.js";

describe("n-scope", () => {
    it("makes a scope from an object literal", async () => {
        const page = await mount(`<div id="a" n-scope="{ n: 1 }"></div>`);
        expect(page.scope("#a").n).toBe(1);
    });

    it("runs the expression with the scope element as $el", async () => {
        const page = await mount(`<div id="a" data-x="hi" n-scope="{ x: $el.dataset.x }"></div>`);
        expect(page.scope("#a").x).toBe("hi");
    });

    it("logs an invalid expression once and leaves the element and its contents alone", async () => {
        const page = await mount(`
            <div id="a" n-scope="{ n: }"><span id="s" n-bind-textcontent="missing"></span><button id="b" n-on-click="count = 1"></button></div>
        `);
        page.$("#b").click();
        expect(page.scope("#a")).toBeFalsy();
        expect(page.window.count).toBeUndefined();
        expect(page.errors).toHaveLength(1);
    });

    it("still sends destroy to what was bound before a broken n-scope wrapped it", async () => {
        const page = await mount(`<div id="d" n-scope="{ gone: 0 }"><p id="p" n-on-destroy="gone++"></p></div>`);
        const wrap = page.document.createElement("div");
        wrap.setAttribute("n-scope", "{ bad: }");
        page.$("#d").append(wrap);
        wrap.append(page.$("#p"));
        page.window.nagi.init(wrap);
        page.window.nagi.destroy(wrap);
        expect(page.scope("#d").gone).toBe(1);
    });

    it("evaluates nothing inside a broken n-scope, and logs it once across later inits", async () => {
        const page = await mount(
            `<div id="o" n-scope><div id="a" n-scope="{ n: }"><div n-scope="effect()"></div></div></div>`,
            { beforeInit: (window) => (window.effect = () => ((window.ran = true), {})) },
        );
        page.window.nagi.init(page.$("#o"));
        expect(page.window.ran).toBeUndefined();
        expect(page.errors).toHaveLength(1);
    });

    it("makes a scope from an object an expression gives", async () => {
        const page = await mount(
            `<div id="a" n-scope="{ n: 1 }"></div><div id="b" n-scope="make($el)"></div>`,
            { beforeInit: (window) => (window.make = (el) => ({ id: el.id })) },
        );
        expect(page.scope("#a").n).toBe(1);
        expect(page.scope("#b").id).toBe("b");
    });

    it("makes an empty scope with no value", async () => {
        const page = await mount(`<div id="d" n-scope></div>`);
        expect(typeof page.scope("#d").$get).toBe("function");
        expect(page.errors).toEqual([]);
    });

    it("logs a value that gives a promise or a primitive, and leaves the element alone", async () => {
        const page = await mount(`
            <div id="a" n-scope="Promise.resolve({ n: 1 })"></div>
            <div id="b" n-scope="'ab'"></div>
        `);
        expect(page.scope("#a")).toBeFalsy();
        expect(page.scope("#b")).toBeFalsy();
        expect(page.errors).toHaveLength(2);
    });

    it("logs an object that throws when read, and goes on with the page", async () => {
        const page = await mount(
            `<div id="a" n-scope="bad()"></div><div n-scope id="b" n-let-x="1"></div>`,
            { beforeInit: (window) => (window.bad = () => ({ get then() { throw new Error("no"); } })) },
        );
        expect(page.scope("#b")?.x).toBe(1);
        expect(page.errors.length).toBeGreaterThan(0);
    });
});

describe("this and $el", () => {
    it("takes this as the scope and $el as the element in n-bind-* and n-on-*", async () => {
        const page = await mount(`
            <div n-scope="{ n: 1, got: null }">
                <span id="s" n-bind-textcontent="this.n"></span>
                <button id="b" n-on-click="this.n++; this.got = $el.id"></button>
            </div>
        `);
        page.$("#b").click();
        expect(page.$("#s").textContent).toBe("2");
        expect(page.scope("#b").got).toBe("b");
    });

    it("takes this as the scope in n-let-*", async () => {
        const page = await mount(`<div n-scope id="d" n-let-a="1" n-let-b="this.a + 1"></div>`);
        expect(page.scope("#d").b).toBe(2);
    });

    it("keeps $el as the handler's element after an await", async () => {
        const page = await mount(`<div n-scope="{ got: null }"><button id="b" n-on-click="await 0; got = $el.id"></button></div>`);
        page.$("#b").click();
        await page.settle();
        expect(page.scope("#b").got).toBe("b");
    });

    it("updates an inner bind when an outer scope adds the name it reads", async () => {
        const page = await mount(`
            <div n-scope><button id="b" n-on-click="this.msg = 'hi'"></button>
                <div n-scope n-let-a="1"><span id="s" n-bind-textcontent="this.msg ?? ''"></span></div>
            </div>
        `);
        page.$("#b").click();
        expect(page.$("#s").textContent).toBe("hi");
    });

    it("keeps $el the element though the scope has a key named $el", async () => {
        const page = await mount(`<div n-scope="{ $el: 'x', got: null }"><button id="b" n-on-click="got = $el.id"></button></div>`);
        page.$("#b").click();
        expect(page.scope("#b").got).toBe("b");
    });

    it("adds a name to the scope written through this", async () => {
        const page = await mount(`
            <div n-scope><button id="b" n-on-click="this.x = 5"></button><span id="s" n-bind-textcontent="this.x ?? ''"></span></div>
        `);
        page.$("#b").click();
        expect(page.$("#s").textContent).toBe("5");
        expect(page.window.x).toBeUndefined();
    });
});

describe("n-scope objects", () => {
    it("keeps the methods and getters of a factory's object, with what they read tracked", async () => {
        const page = await mount(
            `<div n-scope="new Counter()">
                <button id="b" n-on-click="inc()"></button>
                <span id="s" n-bind-textcontent="double"></span>
            </div>`,
            {
                beforeInit: (window) =>
                    (window.Counter = class {
                        n = 1;
                        inc() { this.n++; }
                        get double() { return this.n * 2; }
                    }),
            },
        );
        expect(page.$("#s").textContent).toBe("2");
        page.$("#b").click();
        expect(page.$("#s").textContent).toBe("4");
    });

    it("runs a factory object's setter with the scope as this, even for the value it has", async () => {
        const page = await mount(
            `<div n-scope="new Box()">
                <button id="b" n-on-click="value = undefined"></button>
                <span id="s" n-bind-textcontent="n"></span>
            </div>`,
            { beforeInit: (window) => (window.Box = class { n = 1; set value(v) { this.n++; } }) },
        );
        page.$("#b").click();
        expect(page.$("#s").textContent).toBe("2");
    });

    it("does not change the object the factory returned", async () => {
        const page = await mount(
            `<div id="a" n-scope="shared"></div><div id="b" n-scope="shared"></div>`,
            { beforeInit: (window) => (window.shared = { n: 1 }) },
        );
        page.scope("#a").n = 2;
        expect(page.scope("#b").n).toBe(1);
        expect(page.window.shared.n).toBe(1);
        expect(page.window.shared.$get).toBeUndefined();
    });

    it("makes a frozen object's values writable in the scope", async () => {
        const page = await mount(`
            <div n-scope="Object.freeze({ n: 1 })"><button id="b" n-on-click="n++"></button></div>
        `);
        page.$("#b").click();
        await page.settle();
        expect(page.scope("#b").n).toBe(2);
        expect(page.errors).toEqual([]);
    });

    it("keeps going when a factory's object has a getter named like a helper", async () => {
        const page = await mount(
            `<div id="a" n-scope="new S()"></div><div n-scope id="b" n-let-x="1"></div>`,
            { beforeInit: (window) => (window.S = class { get $refs() { return {}; } }) },
        );
        expect(page.scope("#b")?.x).toBe(1);
    });

    it("takes an object made with Object.create of a plain object", async () => {
        const page = await mount(`
            <div id="d" n-scope="Object.create({ inc() { this.n++ } }, { n: { value: 0, enumerable: true, writable: true } })"></div>
        `);
        const scope = page.scope("#d");
        scope.inc();
        expect(scope.n).toBe(1);
        expect(page.errors).toEqual([]);
    });
});

describe("data-* of the scope's element", () => {
    it("are constants of the scope, named as in dataset", async () => {
        const page = await mount(`
            <div id="d" n-scope n-let-got="null" data-user-id="42" data-model="post">
                <button id="b" n-on-click="got = [userId, model, this.userId]"></button>
            </div>
        `);
        page.$("#b").click();
        expect([...page.scope("#d").got]).toEqual(["42", "post", "42"]);
    });

    it("are found from inner scopes, and an inner name of the same name hides them", async () => {
        const page = await mount(`
            <div n-scope data-a="outer" data-b="outer">
                <div id="i" n-scope n-let-got="null" data-b="inner">
                    <button id="b" n-on-click="got = [a, b]"></button>
                </div>
            </div>
        `);
        page.$("#b").click();
        expect([...page.scope("#i").got]).toEqual(["outer", "inner"]);
    });

    it("are read by n-scope over the names of outer scopes, and by n-let-*", async () => {
        const page = await mount(`
            <div n-scope n-let-x="'outer'" n-let-z="'z'">
                <div id="i" n-scope="{ got: x + z }" data-x="own" data-limit="3" n-let-limit-n="Number(limit)"></div>
            </div>
        `);
        expect(page.scope("#i").got).toBe("ownz");
        expect(page.scope("#i")["limit-n"]).toBe(3);
    });

    it("are not taken from other elements without n-scope", async () => {
        const page = await mount(`
            <div data-outside="x">
                <div id="d" n-scope n-let-got="null">
                    <p data-inside="y"><button id="b" n-on-click="got = [typeof outside, typeof inside, $el.closest('p').dataset.inside]"></button></p>
                </div>
            </div>
        `);
        page.$("#b").click();
        expect([...page.scope("#d").got]).toEqual(["undefined", "undefined", "y"]);
    });

    it("keep the value they had when the scope was made", async () => {
        const page = await mount(`<div id="d" n-scope data-x="a"><span id="s" n-bind-textcontent="x"></span></div>`);
        page.$("#d").setAttribute("data-x", "b");
        expect(page.scope("#d").x).toBe("a");
        expect(page.$("#s").textContent).toBe("a");
    });

    it("throw on an assignment, from the scope or an inner one, and keep their value", async () => {
        const page = await mount(`
            <div id="d" n-scope n-let-got="[]" data-x="a">
                <button id="b" n-on-click="try { x = 'b' } catch (err) { got = [...got, err.name] }"></button>
                <div n-scope><button id="c" n-on-click="try { x = 'c' } catch (err) { got = [...got, err.name] }"></button></div>
            </div>
        `);
        page.$("#b").click();
        page.$("#c").click();
        expect(page.scope("#d").x).toBe("a");
        expect([...page.scope("#d").got]).toEqual(["TypeError", "TypeError"]);
    });

    it("log a name that n-scope or n-let-* gives again, and keep the first", async () => {
        const page = await mount(`<div id="d" n-scope="{ v: 1, w: 1 }" data-v="data" n-let-w="2"></div>`);
        const scope = page.scope("#d");
        expect([scope.v, scope.w]).toEqual(["data", 1]);
        expect(page.errors).toHaveLength(2);
    });
});

describe("data-* of an element without n-scope", () => {
    it("are names in its own n-on-* and n-bind-*, named as in dataset", async () => {
        const page = await mount(`
            <div id="d" n-scope n-let-got="null">
                <button id="b" data-user-id="42" n-on-click="got = userId"></button>
                <span id="s" data-label="hi" n-bind-textcontent="label"></span>
            </div>
        `);
        page.$("#b").click();
        expect(page.scope("#d").got).toBe("42");
        expect(page.$("#s").textContent).toBe("hi");
    });

    it("hide the scope's names of the same name, which are found as before", async () => {
        const page = await mount(`
            <div id="d" n-scope n-let-got="null" n-let-y="'scope'" data-x="scope">
                <button id="b" data-x="own" n-on-click="got = [x, y, this.x]"></button>
            </div>
        `);
        page.$("#b").click();
        expect([...page.scope("#d").got]).toEqual(["own", "scope", "scope"]);
    });

    it("leave the element in the scope around it", async () => {
        const page = await mount(`
            <div id="d" n-scope n-let-got="null">
                <button id="b" data-x="own" n-on-click="got = this === nagi.scope($el.parentElement)"><i n-ref="mark"></i></button>
            </div>
        `);
        page.$("#b").click();
        expect(page.scope("#d").got).toBe(true);
        expect(page.scope("#b")).toBe(page.scope("#d"));
        expect(page.scope("#d").$refs.mark).toBe(page.$("i"));
    });

    it("are read where no scope is around the element", async () => {
        const page = await mount(`<span id="s" data-label="alone" n-bind-textcontent="label"></span>`);
        expect(page.$("#s").textContent).toBe("alone");
    });

    it("keep the value they had when the element was set up", async () => {
        const page = await mount(`
            <div id="d" n-scope n-let-got="null">
                <button id="b" data-x="a" n-on-click="got = x"></button>
            </div>
        `);
        page.$("#b").setAttribute("data-x", "b");
        page.$("#b").click();
        expect(page.scope("#d").got).toBe("a");
    });

    it("leave out a data-* the element writes itself with n-bind-dataset", async () => {
        const page = await mount(`
            <div id="d" n-scope n-let-state="'closed'">
                <div id="p" data-state="closed" data-row-key="k" n-bind-dataset.state="state" n-bind-dataset.row-key="state" n-bind-hidden="state !== 'open'"></div>
                <button id="b" n-on-click="state = 'open'"></button>
            </div>
        `);
        page.$("#b").click();
        expect(page.$("#p").dataset.state).toBe("open");
        expect(page.$("#p").dataset.rowKey).toBe("open");
        expect(page.$("#p").hidden).toBe(false);
    });

    it("log a name of Nagi's own once, and keep the helper", async () => {
        const page = await mount(`
            <div id="d" n-scope n-let-got="null">
                <button id="b" data-$get="x" n-on-click="got = typeof $get"></button>
            </div>
        `);
        page.$("#b").click();
        expect(page.scope("#d").got).toBe("function");
        expect(page.errors).toHaveLength(1);
    });

    it("are not read again on an element that is itself a scope", async () => {
        const page = await mount(`<div id="d" n-scope n-let-got="null" data-$x="1" data-y="own" n-on-click="got = y"></div>`);
        page.$("#d").click();
        expect(page.scope("#d").got).toBe("own");
        expect(page.errors).toHaveLength(1);
    });

    it("hide a field's name of the scope, which this still reads", async () => {
        const page = await mount(`
            <form id="f" n-scope n-form n-let-got="null">
                <input name="q" value="field">
                <button id="b" type="button" data-q="own" n-on-click="got = [q, this.q]"></button>
            </form>
        `);
        page.$("#b").click();
        expect([...page.scope("#f").got]).toEqual(["own", "field"]);
    });

    it("throw on an assignment, and keep their value", async () => {
        const page = await mount(`
            <div id="d" n-scope n-let-got="[]">
                <button id="b" data-x="a" n-on-click="try { x = 'b' } catch (err) { got = [...got, err.name] } got = [...got, x]"></button>
            </div>
        `);
        page.$("#b").click();
        expect([...page.scope("#d").got]).toEqual(["TypeError", "a"]);
    });
});

describe("n-let-*", () => {
    it("adds values of any kind from expressions", async () => {
        const page = await mount(`
            <div n-scope id="d" n-let-count="3" n-let-open="false" n-let-ids="[1, 2]" n-let-name="'Ann'"></div>
        `);
        const scope = page.scope("#d");
        expect(scope.count).toBe(3);
        expect(scope.open).toBe(false);
        expect([...scope.ids]).toEqual([1, 2]);
        expect(scope.name).toBe("Ann");
    });

    it("adds a function that reads and writes the scope by name", async () => {
        const page = await mount(`
            <div n-scope n-let-count="1" n-let-add="(n) => count += n">
                <button id="b" n-on-click="add(2)"></button>
                <span id="s" n-bind-textcontent="count"></span>
            </div>
        `);
        page.$("#b").click();
        expect(page.$("#s").textContent).toBe("3");
    });

    it("logs an n-let-* on an element without n-scope, and makes no scope of it", async () => {
        const page = await mount(`
            <div n-let-a="1"></div>
            <div id="outer" n-scope="{ n: 1 }">
                <div id="d" n-let-b="2"><span id="s" n-bind-textcontent="n + (this.b ?? 0)"></span></div>
            </div>
        `);
        expect(page.scope("#d")).toBe(page.scope("#outer"));
        expect(page.scope("#outer").b).toBeUndefined();
        expect(page.$("#s").textContent).toBe("1");
        expect(page.errors).toHaveLength(2);
    });

    it("runs with the scope's element as $el", async () => {
        const page = await mount(`<div n-scope id="d" n-let-x="$el.id"></div>`);
        expect(page.scope("#d").x).toBe("d");
    });

    it("keeps a name with a dash as written", async () => {
        const page = await mount(`<div n-scope id="d" n-let-is-open="true"></div>`);
        expect(page.scope("#d")["is-open"]).toBe(true);
    });

    it("logs a value that does not make an expression, and gives the scope no such name", async () => {
        const page = await mount(`<div id="d" n-scope n-let-v="(" n-let-ok="1"></div>`);
        const scope = page.scope("#d");
        expect("v" in scope).toBe(false);
        expect(scope.ok).toBe(1);
        expect(page.errors).toHaveLength(1);
    });

    it("owns a $persist it starts by the scope's element", async () => {
        const page = await mount(
            `<div n-scope="{}">
                <button id="b" n-on-click="$get('/x')"></button>
                <div n-scope id="target" n-let-n="1" n-let-start="$persist('n')"></div>
            </div>`,
            { server: () => `<div id="target"></div>` },
        );
        const old = page.scope("#target");
        page.$("#b").click();
        await page.settle();
        old.n = 9;
        expect(page.window.localStorage["_nagiProp-n"]).toBe("1");
    });

    it("tells the watchers started before an n-let-* what it sets", async () => {
        const page = await mount(
            `<div n-scope id="d" n-let-start="$persist('n')" n-let-n="1"></div>`,
            { beforeInit: (window) => (window.localStorage["_nagiProp-n"] = "5") },
        );
        expect(page.scope("#d").n).toBe(1);
        expect(page.window.localStorage["_nagiProp-n"]).toBe("1");
    });

    it("defines a name for an n-let-* with no value", async () => {
        const page = await mount(`<div n-scope id="d" n-let-selected><button id="b" n-on-click="selected = 1"></button></div>`);
        page.$("#b").click();
        expect(page.scope("#d").selected).toBe(1);
        expect(page.window.selected).toBeUndefined();
        expect(page.errors).toEqual([]);
    });
});

describe("names kept for Nagi", () => {
    it("logs an n-let-* named like a helper, and keeps the helper", async () => {
        const page = await mount(`<div id="d" n-scope n-let-$get="() => 1" n-let-__proto__="{}"></div>`);
        const scope = page.scope("#d");
        expect(typeof scope.$get).toBe("function");
        expect(page.errors).toHaveLength(2);
    });

    it("logs an n-scope key named like a helper, and leaves it out, but keeps other names", async () => {
        const page = await mount(`<div id="d" n-scope="{ $x: 1, _nagiY: 2, n: 3 }"></div>`);
        const scope = page.scope("#d");
        expect([Object.hasOwn(scope, "$x"), scope._nagiY, scope.n]).toEqual([false, 2, 3]);
        expect(page.errors).toHaveLength(1);
    });

    it("lets a bind read a key named like an Object.prototype member", async () => {
        const page = await mount(`
            <div n-scope="{ n: 1 }"><span id="s" n-bind-textcontent="String(hasOwnProperty('n'))"></span></div>
        `);
        expect(page.$("#s").textContent).toBe("true");
        expect(page.errors).toEqual([]);
    });

    it("lets a key named like an Object.prototype member be set and bound", async () => {
        const page = await mount(`
            <div n-scope="{ valueOf: 1 }"><span id="s" n-bind-textcontent="valueOf"></span></div>
        `);
        page.scope("#s").valueOf = 2;
        expect(page.$("#s").textContent).toBe("2");
        expect(page.errors).toEqual([]);
    });

    it("keeps Nagi's names out of the scope's keys, though they can still be used", async () => {
        const page = await mount(`
            <div id="d" n-scope="{ a: 1 }" n-let-b="2" n-on-init="this.keys = Object.keys({ ...this }).join()"></div>
        `);
        const scope = page.scope("#d");
        expect(scope.keys).toBe("a,b");
        expect(Object.keys(scope)).toEqual(["a", "b", "keys"]);
        expect(typeof scope.$get).toBe("function");
        expect(scope.$fetching).toBe(false);
    });
});

describe("outer scopes", () => {
    const html = `
        <div id="outer" n-scope="{ count: 1, name: 'outer', items: [1, 2, 3], remove(id) { this.items = this.items.filter((i) => i !== id) } }">
            <section n-scope id="inner" n-let-name="'inner'" n-let-id="2">
                <span id="name" n-bind-textcontent="name"></span>
                <span id="count" n-bind-textcontent="count"></span>
                <span id="items" n-bind-textcontent="items.join(',')"></span>
                <button id="inc" n-on-click="count++"></button>
                <button id="rename" n-on-click="name = 'x'"></button>
                <button id="remove" n-on-click="remove(id)"></button>
            </section>
        </div>
    `;

    it("reads the nearest scope first, and outer scopes for what it lacks", async () => {
        const page = await mount(`
            <div n-scope="{ outer: 'o', both: 'outer' }">
                <div n-scope="{ inner: 'i', both: 'inner' }">
                    <span id="s" n-bind-textcontent="outer + ':' + inner + ':' + both"></span>
                </div>
            </div>
        `);
        expect(page.$("#s").textContent).toBe("o:i:inner");
    });

    it("reads a name the inner scope lacks from the outer one, the inner one first", async () => {
        const page = await mount(html);
        expect(page.$("#name").textContent).toBe("inner");
        expect(page.$("#count").textContent).toBe("1");
    });

    it("runs an inner bind again when the outer value changes", async () => {
        const page = await mount(html);
        page.scope("#outer").count = 5;
        expect(page.$("#count").textContent).toBe("5");
    });

    it("writes to the scope that has the name", async () => {
        const page = await mount(html);
        page.$("#inc").click();
        page.$("#rename").click();
        expect(page.scope("#outer").count).toBe(2);
        expect(page.scope("#outer").name).toBe("outer");
        expect(page.scope("#inner").name).toBe("x");
        expect(Object.hasOwn(page.scope("#inner"), "count")).toBe(false);
    });

    it("calls an outer method with what it reads and writes reaching the outer scope", async () => {
        const page = await mount(html);
        page.$("#remove").click();
        expect(page.$("#items").textContent).toBe("1,3");
    });

    it("goes out more than one scope", async () => {
        const page = await mount(`
            <div n-scope n-let-a="1"><div n-scope n-let-b="2"><div n-scope n-let-c="3"><span id="s" n-bind-textcontent="a + b + c"></span></div></div></div>
        `);
        expect(page.$("#s").textContent).toBe("6");
    });

    it("evaluates an inner n-let-* with the outer names", async () => {
        const page = await mount(`<div n-scope n-let-base="10"><div n-scope id="d" n-let-twice="base * 2"></div></div>`);
        expect(page.scope("#d").twice).toBe(20);
    });

    it("uses the innermost scope's helpers", async () => {
        let answer;
        const page = await mount(
            `<div id="outer" n-scope><div id="inner" n-scope><button id="b" n-on-click="$get('/x')"></button></div></div>`,
            { server: () => new Promise((resolve) => (answer = resolve)) },
        );
        page.$("#b").click();
        expect(page.scope("#inner").$fetching).toBe(true);
        expect(page.scope("#outer").$fetching).toBe(false);
        answer("");
        await page.settle();
    });

    it("runs an outer method with the outer scope as this", async () => {
        let answer;
        const page = await mount(
            `<div id="outer" n-scope="{ open() { this.isOpen = true }, save() { this.$get('/s') } }">
                <span id="s" n-bind-hidden="!isOpen"></span>
                <section n-scope n-let-x="1"><button id="b" n-on-click="open(); save()"></button></section>
            </div>`,
            { server: () => new Promise((resolve) => (answer = resolve)) },
        );
        page.$("#b").click();
        const outer = page.scope("#outer");
        expect(outer.isOpen).toBe(true);
        expect(page.$("#s").hidden).toBe(false);
        expect(outer.$fetching).toBe(true);
        answer("");
        await page.settle();
    });

    it("gives the same function each time an outer method is read", async () => {
        const page = await mount(`<div n-scope="{ f() {} }"><div n-scope id="i" n-let-x="1"></div></div>`);
        const inner = page.scope("#i");
        expect(inner.f).toBe(inner.f);
    });

    it("lets n-scope read the names of outer scopes once, as n-let-* does", async () => {
        const page = await mount(`
            <div id="o" n-scope="{ price: 2, qty: 3 }">
                <div id="i" n-scope="{ total: price * qty }" n-let-same="price * qty"></div>
            </div>
        `);
        const inner = page.scope("#i");
        expect([inner.total, inner.same]).toEqual([6, 6]);
        page.scope("#o").price = 5;
        expect([inner.total, inner.same]).toEqual([6, 6]);
    });

    it("calls an outer method from n-scope with the outer scope as this", async () => {
        const page = await mount(`
            <div n-scope="{ a: 1, read() { return Object.keys(this).join() } }"><div id="i" n-scope="{ got: read() }"></div></div>
        `);
        expect(page.scope("#i").got).toBe("a,read");
    });

    it("leaves the outer names to the evaluation of n-scope, not to the methods it makes", async () => {
        const page = await mount(`
            <div id="o" n-scope="{ count: 0 }">
                <div id="i" n-scope="{ count: 10, inc() { try { count++ } catch {} this.count++ } }"></div>
            </div>
        `);
        page.scope("#i").inc();
        expect([page.scope("#o").count, page.scope("#i").count]).toEqual([0, 11]);
    });

    it("gives n-scope and n-let-* the same outer method", async () => {
        const page = await mount(`
            <div n-scope="{ a() {} }">
                <div id="i" n-scope="{ fa: a }" n-let-la="a"></div>
            </div>
        `);
        const inner = page.scope("#i");
        expect(inner.fa).toBe(inner.la);
        expect(inner.fa).toBe(inner.a);
    });

    it("keeps the properties of an outer function read from n-scope", async () => {
        const page = await mount(
            `<div n-scope="{ Lib: window.Lib }"><div id="i" n-scope="{ x: Lib.make(), y: typeof Lib.prototype, z: new Lib().made }"></div></div>`,
            {
                beforeInit: (window) => {
                    window.Lib = function () { this.made = true; };
                    window.Lib.make = () => 1;
                },
            },
        );
        const inner = page.scope("#i");
        expect([inner.x, inner.y, inner.z]).toEqual([1, "object", true]);
    });

    it("does not let n-scope write the names of outer scopes", async () => {
        const page = await mount(`<div id="o" n-scope="{ count: 0 }"><div id="i" n-scope="{ x: (count = 5) }"></div></div>`);
        expect(page.scope("#o").count).toBe(0);
    });

    it("keeps Nagi's names of outer scopes out of n-scope, and outer names before globals", async () => {
        const page = await mount(
            `<div n-scope="{ label: 'outer' }">
                <div id="i" n-scope="{ got: [typeof $get, typeof $refs, label].join() }"></div>
            </div>`,
            { beforeInit: (window) => (window.label = "global") },
        );
        expect(page.scope("#i").got).toBe("undefined,undefined,outer");
    });
});

describe("finding scopes", () => {
    it("skips everything under n-ignore", async () => {
        const page = await mount(`
            <div n-scope="{ n: 1 }">
                <div n-ignore><span id="s" n-bind-textcontent="n">x</span></div>
            </div>
        `);
        await page.settle();
        expect(page.$("#s").textContent).toBe("x");
    });

    it("finds the nearest scope from inside nested ones", async () => {
        const page = await mount(`
            <div n-scope n-let-a="'outer'"><div n-scope n-let-a="'inner'"><span id="s" n-bind-textcontent="a"></span></div></div>
        `);
        expect(page.$("#s").textContent).toBe("inner");
    });

    it("makes the scopes in what a factory adds, and none for what it takes away", async () => {
        const page = await mount(
            `<div n-scope="build($el)"><div n-scope id="gone" n-let-x="window.ran = true"></div></div>`,
            {
                beforeInit: (window) =>
                    (window.build = (el) => {
                        el.innerHTML = `<div n-scope n-let-a="'inner'"><span id="s" n-bind-textcontent="a"></span></div>`;
                        return { a: "outer" };
                    }),
            },
        );
        expect(page.$("#s").textContent).toBe("inner");
        expect(page.window.ran).toBeUndefined();
    });

    it("binds what a factory adds", async () => {
        const page = await mount(
            `<div n-scope="build($el)"></div>`,
            {
                beforeInit: (window) =>
                    (window.build = (el) => {
                        el.innerHTML = `<span id="s" n-bind-textcontent="name"></span>`;
                        return { name: "Ann" };
                    }),
            },
        );
        expect(page.$("#s").textContent).toBe("Ann");
    });

    it("goes on after a scope replaces its own element", async () => {
        const page = await mount(
            `<div id="a" n-scope="swapOut($el)"></div><div n-scope id="b" n-let-x="1"></div>`,
            {
                beforeInit: (window) =>
                    (window.swapOut = (el) => {
                        el.replaceWith(el.ownerDocument.createElement("div"));
                        return {};
                    }),
            },
        );
        expect(page.scope("#b")?.x).toBe(1);
    });

    it("makes the scopes between an element a factory moves later and where it lands", async () => {
        const page = await mount(
            `<div id="a" n-scope="moveAfter($el)"></div>
            <div n-scope id="b" n-let-x="1"><span id="s" n-bind-textcontent="x"></span></div>`,
            {
                beforeInit: (window) =>
                    (window.moveAfter = (el) => {
                        el.ownerDocument.getElementById("b").after(el);
                        return {};
                    }),
            },
        );
        expect(page.$("#s").textContent).toBe("1");
    });

    it("goes on after a scope takes its element's parent out of the page", async () => {
        const page = await mount(
            `<section id="w"><div n-scope="(document.getElementById('w').replaceWith(document.createElement('section')), {})"></div></section>
            <div n-scope n-let-x="1"><span id="s" n-bind-textcontent="x"></span></div>`,
        );
        expect(page.$("#s").textContent).toBe("1");
    });

    it("leaves the scope and binds of an element a factory moves in", async () => {
        const page = await mount(
            `<div n-scope id="cart" n-let-items="1"><button id="b" n-on-click="items++"></button><span id="s" n-bind-textcontent="items"></span></div>
            <div n-scope><button id="load" n-on-click="$get('/x')"></button></div>
            <div id="target"></div>`,
            {
                server: () => `<div id="target" n-scope="take($el)"></div>`,
                beforeInit: (window) =>
                    (window.take = (el) => {
                        el.append(el.ownerDocument.getElementById("cart"));
                        return {};
                    }),
            },
        );
        const scope = page.scope("#cart");
        page.$("#b").click();
        page.$("#load").click();
        await page.settle();
        expect(page.scope("#cart")).toBe(scope);
        page.$("#b").click();
        expect(scope.items).toBe(3);
        expect(page.$("#s").textContent).toBe("3");
    });

    it("makes the scopes inside an element a factory moves earlier", async () => {
        const page = await mount(`
            <div id="x"></div>
            <section>
                <div n-scope="(document.getElementById('x').append($el), {})">
                    <div n-scope n-let-a="1"><span id="s" n-bind-textcontent="a"></span></div>
                </div>
            </section>
        `);
        expect(page.$("#s").textContent).toBe("1");
    });
});
