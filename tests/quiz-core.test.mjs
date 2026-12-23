import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const core = require('../pages/assets/quiz-core.js');

test('parseQuizCsv: parses UTF-8 BOM, quoted commas/newlines, and trims trailing empties', () => {
  const csv = [
    '\uFEFFindex,group,quiz,answer,instruction,1,2,3,4',
    '1,0,"カンマ,と""引用符""を含む問題",2,"解説文です",選択肢A,選択肢B,選択肢C,',
    '2,0,"改行を\n含む問題",1,,正解選択肢,不正解選択肢,,'
  ].join('\r\n');

  const res = core.parseQuizCsv(csv);
  assert.equal(res.questions.length, 2);
  assert.equal(res.reindexed, 0);
  assert.equal(res.questions[0].quiz, 'カンマ,と"引用符"を含む問題');
  assert.deepEqual(res.questions[0].choices, ['選択肢A', '選択肢B', '選択肢C']);
  assert.equal(res.questions[1].quiz, '改行を\n含む問題');
  assert.equal(res.questions[1].answer, 1);
});

test('parseQuizCsv: auto-reindexes duplicate index values safely', () => {
  const csv = [
    'index,group,quiz,answer,instruction,1,2',
    '1,0,問1,1,,A,B',
    '1,0,問2,2,,C,D',
    '3,0,問3,1,,E,F'
  ].join('\n');

  const res = core.parseQuizCsv(csv);
  assert.equal(res.reindexed, 1);
  const indices = res.questions.map(q => q.index);
  assert.equal(new Set(indices).size, 3);
  assert.deepEqual(indices, [1, 2, 3]);
});

test('selectQuestionsCycled: keeps group>0 units together in index order and cycles without repeats', () => {
  const questions = [
    { index: 1, group: 0, quiz: 'Q1', answer: 1, instruction: '', choices: ['A', 'B'] },
    { index: 2, group: 5, quiz: 'G5-1', answer: 1, instruction: '', choices: ['A', 'B'] },
    { index: 3, group: 5, quiz: 'G5-2', answer: 2, instruction: '', choices: ['A', 'B'] },
    { index: 4, group: 0, quiz: 'Q4', answer: 1, instruction: '', choices: ['A', 'B'] }
  ];

  // 1回目: 全問選択
  const first = core.selectQuestionsCycled(questions, -1, new Set(), () => 0.42);
  assert.equal(first.selected.length, 4);
  assert.equal(first.resetHappened, false);
  const g5Pos = first.selected.findIndex(q => q.index === 2);
  assert.equal(first.selected[g5Pos + 1].index, 3);

  // 2回目: 全て出題済みなら自動で1周リセット
  const second = core.selectQuestionsCycled(questions, 2, new Set([1, 2, 3, 4]), () => 0.42);
  assert.equal(second.resetHappened, true);
  assert.ok(second.selected.length >= 2);
});

test('mergeQuestionSets: offsets both index and non-zero group to prevent collisions', () => {
  const q1 = [
    { index: 1, group: 0, quiz: 'A1', answer: 1, instruction: '', choices: ['1', '2'] },
    { index: 2, group: 1, quiz: 'A2', answer: 1, instruction: '', choices: ['1', '2'] }
  ];
  const q2 = [
    { index: 1, group: 0, quiz: 'B1', answer: 2, instruction: '', choices: ['1', '2'] },
    { index: 2, group: 1, quiz: 'B2', answer: 2, instruction: '', choices: ['1', '2'] }
  ];

  const merged = core.mergeQuestionSets(q1, q2);
  assert.equal(merged.length, 4);
  assert.deepEqual(merged.map(q => q.index), [1, 2, 3, 4]);
  // group=0 stays 0; group=1 in q2 is offset to 2
  assert.deepEqual(merged.map(q => q.group), [0, 1, 0, 2]);
});

test('computeSetStats: uses monotonic id to determine latest answer per question', () => {
  const setObj = {
    id: 'set-1',
    questions: [
      { index: 1, group: 0, quiz: 'Q1', answer: 1, instruction: '', choices: ['A', 'B'] },
      { index: 2, group: 0, quiz: 'Q2', answer: 2, instruction: '', choices: ['A', 'B'] }
    ]
  };
  const history = [
    { id: 1, setId: 'set-1', quizIndex: 1, isCorrect: false, ts: 1000 },
    { id: 2, setId: 'set-1', quizIndex: 1, isCorrect: true, ts: 1000 }, // 同じmsでもidが大きい方が最新
    { id: 3, setId: 'set-1', quizIndex: 2, isCorrect: false, ts: 1001 }
  ];

  const stats = core.computeSetStats(setObj, history, { 'set-1': [1, 2] });
  assert.equal(stats.total, 2);
  assert.equal(stats.answered, 2);
  assert.equal(stats.correct, 1);
  assert.equal(stats.wrong, 1);
  assert.equal(stats.rate, 50);
  assert.equal(stats.askedCount, 2);
});

test('questionsToCsv: round-trips parsed questions cleanly', () => {
  const questions = [
    { index: 1, group: 0, quiz: 'Test, "Q"', answer: 2, instruction: 'Memo', choices: ['A', 'B', 'C'] }
  ];
  const csv = core.questionsToCsv(questions);
  const parsed = core.parseQuizCsv(csv);
  assert.equal(parsed.questions.length, 1);
  assert.equal(parsed.questions[0].quiz, 'Test, "Q"');
  assert.deepEqual(parsed.questions[0].choices, ['A', 'B', 'C']);
});

test('decodeCsvBuffer: decodes UTF-8 and falls back to Shift_JIS cleanly', () => {
  const utf8Bytes = new TextEncoder().encode('テスト,問題');
  assert.equal(core.decodeCsvBuffer(utf8Bytes.buffer), 'テスト,問題');

  // Shift_JIS bytes for "あ" (0x82 0xA0)
  const sjisBytes = new Uint8Array([0x82, 0xa0]);
  assert.equal(core.decodeCsvBuffer(sjisBytes.buffer), 'あ');
});

test('parseQuizCsv: 途中に空欄の選択肢があっても、正解の番号がずれない', () => {
  const head = 'index,group,quiz,answer,instruction,1,2,3,4\n';
  const [q] = core.parseQuizCsv(head + '1,0,C が正解,3,,A,,C,D').questions;
  assert.deepEqual(q.choices, ['A', 'C', 'D']);
  assert.equal(q.choices[q.answer - 1], 'C');
  // 空欄を正解に指定した行、範囲の外の行、選択肢が1つの行は読み込みません
  assert.equal(core.parseQuizCsv(head + '1,0,空欄が正解,2,,A,,C,D').skipped, 1);
  assert.equal(core.parseQuizCsv(head + '1,0,範囲の外,9,,A,B,C,D').skipped, 1);
  assert.equal(core.parseQuizCsv(head + '1,0,選択肢が1つ,1,,A,,,').skipped, 1);
});

test('computeSetStats: 今のセットにない問題の履歴を数えない', () => {
  const setObj = { id: 's', questions: [{ index: 1 }, { index: 2 }] };
  const history = [1, 2, 3, 4].map(n => ({ id: n, setId: 's', quizIndex: n, isCorrect: true }));
  const stats = core.computeSetStats(setObj, history, { s: [1, 2, 3, 4] });
  assert.deepEqual([stats.answered, stats.correct, stats.rate, stats.askedCount], [2, 2, 100, 2]);
});

test('normalizeBackup: 正しいものは受け入れ、壊れたものは受け入れない', () => {
  const q = { index: 1, group: 0, quiz: '問', answer: 1, instruction: '', choices: ['A', 'B'] };
  const state = {
    sets: [{ id: 's', name: 'セット', questions: [q] }],
    history: [{ id: 1, setId: 's', quizIndex: 1, isCorrect: true }, { broken: true }],
    askedCycle: { s: [1] },
    activeSession: { setId: 's' },
    nextHistoryId: 2
  };
  const ok = core.normalizeBackup({ version: 1, state });
  assert.equal(ok.sets.length, 1);
  assert.equal(ok.history.length, 1);
  assert.equal(ok.activeSession, null);
  assert.equal(ok.xp, 0);

  for (const bad of [null, 1, {}, { sets: 1 }, { sets: [{ id: 's', name: 'x', questions: [{ index: 1 }] }], history: [] },
    { sets: [{ id: 's', name: 'x', questions: [{ ...q, answer: 3 }] }], history: [] }]) {
    assert.equal(core.normalizeBackup(bad), null);
  }
});

test('サンプル問題: 10問すべてを読み込める', () => {
  globalThis.window = {};
  require('../pages/assets/samples.js');
  const res = core.parseQuizCsv(globalThis.window.QuizSamples.IT_BASIC);
  assert.equal(res.questions.length, 10);
  assert.equal(res.skipped + res.reindexed, 0);
  assert.ok(res.questions.every(q => q.instruction));
});
