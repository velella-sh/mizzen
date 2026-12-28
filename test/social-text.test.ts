import assert from "node:assert/strict";
import { test } from "node:test";
import { fitText, isRtl } from "../src/social/text.ts";

/** Every character is half the font size wide, so the arithmetic is checkable by hand. */
const measure = (text: string, size: number): number => [...text].length * size * 0.5;
const base = { width: 400, maxSize: 40, minSize: 20, maxLines: 3, measure };

test("a short title stays on one line at the largest size", () => {
  const fit = fitText({ ...base, text: "Hello world" });
  assert.deepEqual(fit.lines, ["Hello world"]);
  assert.equal(fit.size, 40);
  assert.equal(fit.truncated, false);
});

test("a long title shrinks until it fits", () => {
  const text = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen";
  const fit = fitText({ ...base, text });
  assert.ok(fit.size < 40 && fit.size >= 20);
  assert.ok(fit.lines.length <= 3);
  assert.equal(fit.lines.join(" "), text);
  for (const line of fit.lines) assert.ok(measure(line, fit.size) <= 400);
  assert.equal(fit.truncated, false);
});

test("a text too long for any size is cut with an ellipsis on the last line", () => {
  const fit = fitText({ ...base, text: "word ".repeat(80) });
  assert.equal(fit.size, 20);
  assert.equal(fit.lines.length, 3);
  assert.equal(fit.truncated, true);
  assert.ok(fit.lines[2]!.endsWith("…"));
  assert.ok(measure(fit.lines[2]!, 20) <= 400);
});

test("a single very long word is broken instead of overflowing", () => {
  const fit = fitText({ ...base, text: "x".repeat(70) });
  assert.equal(fit.truncated, false);
  assert.ok(fit.lines.length > 1);
  assert.equal(fit.lines.join(""), "x".repeat(70));
  for (const line of fit.lines) assert.ok(measure(line, fit.size) <= 400);
  const cut = fitText({ ...base, text: "x".repeat(400) });
  assert.equal(cut.truncated, true);
  assert.equal(cut.lines.length, 3);
});

test("white space collapses and empty text gives no lines", () => {
  assert.deepEqual(fitText({ ...base, text: "  a \n\t b  " }).lines, ["a b"]);
  assert.deepEqual(fitText({ ...base, text: "   " }).lines, []);
});

test("Persian text is marked right to left and wraps like any other", () => {
  const text = "نصب همیشه‌سبز روی یک دستگاه تازه در کمتر از پنج دقیقه";
  const fit = fitText({ ...base, text });
  assert.equal(fit.rtl, true);
  assert.equal(fit.lines.join(" "), text);
  assert.equal(isRtl("Install"), false);
  assert.equal(isRtl("123 نصب"), true);
  assert.equal(isRtl("Node نصب"), false);
});

test("the same input always gives the same lines", () => {
  const input = { ...base, text: "alpha beta gamma delta epsilon zeta eta theta iota kappa" };
  assert.deepEqual(fitText(input), fitText(input));
});

test("decimal font sizes keep the same one-step candidates", () => {
  const measures = (text: string, size: number): number => [...text].length * size * 0.5;
  const decimal = { width: 100, maxSize: 24.3, minSize: 20.3, maxLines: 1, measure: measures };
  const fit = fitText({ ...decimal, text: "abcdefghi" });
  const sizes: number[] = [];
  for (let size = decimal.maxSize; size >= decimal.minSize; size -= 1) sizes.push(size);
  const expected = sizes.find((size) => measures("abcdefghi", size) <= decimal.width);
  assert.equal(fit.size, expected);
  assert.deepEqual(fit.lines, ["abcdefghi"]);
  assert.equal(fit.truncated, false);
  assert.equal(fitText({ ...decimal, maxSize: 24.3, minSize: 24.3, text: "abc" }).size, 24.3);
});

test("combining marks stay attached to their base character in broken words", () => {
  const marks = (text: string, size: number): number => {
    let count = 0;
    for (const char of text) if (!/^\p{M}$/u.test(char)) count += 1;
    return count * size * 0.5;
  };
  const word = "e\u0301".repeat(50);
  const fit = fitText({ ...base, width: 100, maxSize: 20, minSize: 20, maxLines: 10, text: word, measure: marks });
  assert.equal(fit.truncated, false);
  assert.equal(fit.lines.join(""), word);
  for (const line of fit.lines) {
    assert.ok(marks(line, 20) <= 100);
    assert.ok(!/^\p{M}/u.test(line));
    assert.ok(line.endsWith("\u0301"));
  }
});

test("ellipsis never leaves a combining mark before it", () => {
  const marks = (text: string, size: number): number => {
    let count = 0;
    for (const char of text) if (!/^\p{M}$/u.test(char) && char !== "…") count += 1;
    return count * size * 0.5;
  };
  const fit = fitText({ ...base, width: 50, maxSize: 20, minSize: 20, maxLines: 1, text: "a\u0301".repeat(10) + "b", measure: marks });
  assert.equal(fit.truncated, true);
  assert.equal(fit.lines.length, 1);
  assert.ok(fit.lines[0]!.endsWith("…"));
  assert.ok(!/[\p{M}]…$/u.test(fit.lines[0]!));
  assert.ok(marks(fit.lines[0]!, 20) <= 50);
});

test("right-to-left long words break and ellipsize like left-to-right text", () => {
  const word = "نصب".repeat(30);
  const broken = fitText({ ...base, width: 120, maxSize: 20, minSize: 20, maxLines: 20, text: word });
  assert.equal(broken.rtl, true);
  assert.equal(broken.truncated, false);
  assert.equal(broken.lines.join(""), word);
  for (const line of broken.lines) assert.ok(measure(line, 20) <= 120);
  const cut = fitText({ ...base, width: 120, maxSize: 20, minSize: 20, maxLines: 1, text: word });
  assert.equal(cut.rtl, true);
  assert.equal(cut.truncated, true);
  assert.ok(cut.lines[0]!.endsWith("…"));
  assert.ok(measure(cut.lines[0]!, 20) <= 120);
});

test("ellipsis gives the exact shortened line and still returns an ellipsis when only it remains", () => {
  const narrow = { ...base, width: 60, maxSize: 20, minSize: 20, maxLines: 1 };
  assert.deepEqual(fitText({ ...narrow, text: "abcdefghij klmnop" }).lines, ["abcde…"]);
  const tiny = fitText({ ...narrow, width: 5, text: "abc def" });
  assert.equal(tiny.truncated, true);
  assert.deepEqual(tiny.lines, ["…"]);
});

test("wrapping measures linearly in candidate words, not once per prefix per size", () => {
  let calls = 0;
  const counting = (text: string, size: number): number => {
    calls += 1;
    return [...text].length * size * 0.5;
  };
  const fit = fitText({ ...base, text: "word ".repeat(80), measure: counting });
  assert.equal(fit.truncated, true);
  assert.ok(calls < 500, `expected fewer than 500 measurements, got ${String(calls)}`);
});
