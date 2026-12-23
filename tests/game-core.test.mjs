import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const game = createRequire(import.meta.url)('../pages/assets/game-core.js');

test('ScoreKeeper: 続けて正解すると点が増え、間違えるとコンボが切れる', () => {
  const k = new game.ScoreKeeper();
  assert.deepEqual([true, true, true, false, true].map(x => k.answer(x)), [100, 120, 140, 0, 100]);
  assert.deepEqual([k.score, k.combo, k.maxCombo], [460, 1, 3]);
});

test('ScoreKeeper: 上乗せは200点まで。中断した続きから数えられる', () => {
  const k = new game.ScoreKeeper({ score: 1000, combo: 30, maxCombo: 30 });
  assert.equal(k.answer(true), 300);
  assert.equal(k.score, 1300);
});

test('rankOf: 境目の値', () => {
  assert.deepEqual([[10, 10], [8, 10], [79, 100], [5, 10], [4, 10], [0, 0]].map(([a, b]) => game.rankOf(a, b)), ['S', 'A', 'B', 'B', 'C', 'C']);
});

test('levelOf: 必要な量は 100、150、200 と増える。壊れた値はレベル1にする', () => {
  assert.deepEqual([0, 99, 100, 249, 250, 450].map(x => game.levelOf(x).level), [1, 1, 2, 2, 3, 4]);
  assert.deepEqual(game.levelOf(120), { level: 2, current: 20, need: 150 });
  assert.equal(game.levelOf('x').level, 1);
});
