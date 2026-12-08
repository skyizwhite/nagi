import { describe, expect, it } from "vitest";
import { mount } from "./helpers.js";

describe("n-ref", () => {
    const swapOnce = async (page) => {
        page.$("#b").click();
        await page.settle();
    };

    it("puts the element in its scope's $refs", async () => {
        const page = await mount(`
            <div id="d" n-scope="{}"><input n-ref="field" id="i"></div>
        `);
        expect(page.scope("#d").$refs.field).toBe(page.$("#i"));
    });

    it("forgets the $refs of the children it removes", async () => {
        const page = await mount(
            `<div id="target" n-scope="{}">
                <button id="b" n-on-click="$get('/x')"></button>
                <input n-ref="box">
            </div>`,
            { server: () => `<div id="target" n-swap="inner"><button id="b2"></button></div>` },
        );
        await swapOnce(page);
        expect(page.scope("#target").$refs.box).toBeUndefined();
    });

    it("keeps a ref the new children set under the same name", async () => {
        const page = await mount(
            `<div id="target" n-scope="{}">
                <button id="b" n-on-click="$get('/x')"></button>
                <input n-ref="box">
            </div>`,
            { server: () => `<div id="target" n-swap="inner"><input id="new" n-ref="box"></div>` },
        );
        await swapOnce(page);
        expect(page.scope("#target").$refs.box).toBe(page.$("#new"));
    });

    it("logs an n-ref outside any scope", async () => {
        const page = await mount(`<input id="i" n-ref="field">`);
        expect(page.errors).toHaveLength(1);
    });

    it("finds a ref of an outer scope from an inner one, the nearer scope first", async () => {
        const page = await mount(`
            <div n-scope>
                <dialog n-ref="dialog" id="outer-dialog"></dialog>
                <p n-ref="note" id="outer-note"></p>
                <div id="inner" n-scope><p n-ref="note" id="inner-note"></p></div>
            </div>
        `);
        const refs = page.scope("#inner").$refs;
        expect(refs.dialog).toBe(page.$("#outer-dialog"));
        expect(refs.note).toBe(page.$("#inner-note"));
        expect("dialog" in refs).toBe(true);
    });

    it("puts an element that makes its own scope in the scope around it", async () => {
        const page = await mount(`<div id="d" n-scope><dialog id="dlg" n-scope="{ open: false }" n-ref="dialog"></dialog></div>`);
        expect(page.scope("#d").$refs.dialog).toBe(page.$("#dlg"));
    });

    it("keeps the ref of a scope element with no scope around it in its own scope", async () => {
        const page = await mount(`<main id="m" n-scope n-ref="page"></main>`);
        expect(page.scope("#m").$refs.page).toBe(page.$("#m"));
        expect(page.errors).toEqual([]);
    });

    it("turns $refs into text, and lists the refs of its own scope", async () => {
        const page = await mount(`
            <div id="d" n-scope>
                <i id="a" n-ref="a"></i>
                <div id="inner" n-scope><i id="b" n-ref="b"></i><span id="s" n-bind-textcontent="Object.keys($refs).sort().join() + String($refs).length"></span></div>
            </div>
        `);
        expect(page.$("#s").textContent).toBe("b15");
        page.window.nagi.destroy(page.$("#b"));
        expect(Object.keys(page.scope("#inner").$refs)).toEqual([]);
    });

    it("takes __proto__ as a ref name like any other", async () => {
        const page = await mount(`<div id="d" n-scope><i id="p" n-ref="__proto__"></i></div>`);
        const refs = page.scope("#d").$refs;
        expect(refs.__proto__).toBe(page.$("#p"));
        page.window.nagi.destroy(page.$("#p"));
        expect(Object.keys(refs)).toEqual([]);
    });

    it("hands a name to a new element when the one holding it left the page", async () => {
        const page = await mount(`<div id="d" n-scope><div id="top"></div><i id="old" n-ref="x"></i></div>`);
        page.$("#old").remove();
        page.$("#top").insertAdjacentHTML("beforeend", `<i id="new" n-ref="x"></i>`);
        page.window.nagi.init(page.$("#new"));
        expect(page.scope("#d").$refs.x).toBe(page.$("#new"));
    });
});

