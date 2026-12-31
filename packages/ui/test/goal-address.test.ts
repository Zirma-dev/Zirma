/** What is typed where a web page's address goes (pages/goal/address.ts): an address, said in full or not, or words to search
 * the web for. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { addressTyped, searchFor } from "../src/pages/goal/address.ts";

test("an address opens as one, with or without its scheme; a page of this computer over http", () => {
  for (const [said, opens] of [
    ["https://course.example.edu/a?b=c#d", "https://course.example.edu/a?b=c#d"], ["http://example.org", "http://example.org/"], ["  example.org  ", "https://example.org/"],
    ["www.example.co.uk/wiki/Foo_(bar)", "https://www.example.co.uk/wiki/Foo_(bar)"], ["example.org?q=1", "https://example.org/?q=1"],
    ["localhost:5173/app", "http://localhost:5173/app"], ["localhost", "http://localhost/"], ["127.0.0.1:8080", "http://127.0.0.1:8080/"], ["mybox:3000", "http://mybox:3000/"],
  ]) assert.equal(addressTyped(said!), opens, said);
});

test("anything else is searched for; nothing typed opens nothing", () => {
  for (const said of ["roadmap", "how to learn C++ & Rust?", "example.org is down", "3.14", "javascript:alert(1)", "file:///etc/hosts", "a/b", "box:99999"]) assert.equal(addressTyped(said), searchFor(said), said);
  assert.equal(new URL(searchFor(" C++ & Rust? ")).searchParams.get("q"), "C++ & Rust?");
  assert.equal(addressTyped("   "), null);
});
