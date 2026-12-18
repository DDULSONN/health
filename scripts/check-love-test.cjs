/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const source = fs.readFileSync(path.join(__dirname, "../lib/love-test.ts"), "utf8");
const quiz = {};
new Function("exports", ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText)(quiz);

test("12 questions, four dimensions, three votes each and no ties", () => {
  assert.equal(quiz.questions.length, 12);
  const axes = new Set(quiz.questions.map(q => q.axis));
  assert.equal(axes.size, 4);
  for (const axis of axes) {
    const questions = quiz.questions.filter(q => q.axis === axis);
    assert.equal(questions.length, 3);
    assert.equal(new Set(questions.map(q => q.first)).size, 2);
    assert.ok(questions.every(q => new Set(q.answers).size === 2));
  }
  assert.throws(() => quiz.scoreQuiz([]));
  assert.throws(() => quiz.scoreQuiz(Array(12).fill(4)));
  assert.throws(() => quiz.scoreQuiz(Array(12)));
});

test("every type is equally reachable, including by inverse answers; shared URLs contain only a known type", () => {
  const counts = new Map();
  for (let mask = 0; mask < 4096; mask++) {
    const answers = quiz.questions.map((_, i) => (mask >> i) & 1);
    const type = quiz.scoreQuiz(answers);
    counts.set(type.id, (counts.get(type.id) ?? 0) + 1);
    assert.ok(type.strength && type.caution && type.date && type.quote);
    assert.equal(quiz.compareTypes(type, type).common.length, 4);
    const opposite = quiz.scoreQuiz(answers.map(v => 1 - v));
    assert.equal(quiz.compareTypes(type, opposite).common.length, 0);
    const url = quiz.resultPath(type);
    assert.match(url, /^\/love-test\?t=[a-z]+$/);
    assert.equal(quiz.typeForId(url.split("=")[1]), type);
  }
  assert.equal(counts.size, 16);
  assert.ok([...counts.values()].every(n => n === 256));
});

test("invalid and duplicate share parameters fall back to the start screen", () => {
  for (const id of [null, undefined, "constructor", "__proto__", "unknown", ["captain", "coach"]]) {
    assert.equal(quiz.typeForId(id), undefined);
  }
});
