/* ゲームの決まり(得点・コンボ・ランク・レベル)。画面に触れないため、Node.js の単体テストでも使います。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GameCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /** 1回の出題の、得点とコンボを数えます。 */
  class ScoreKeeper {
    /**
     * @param {object} saved 中断中の記録(score・combo・maxCombo)。ない項目は 0 から始めます
     */
    constructor(saved = {}) {
      this.score = Number(saved.score) || 0;
      this.combo = Number(saved.combo) || 0;
      this.maxCombo = Number(saved.maxCombo) || 0;
    }

    /**
     * 1問の正誤を反映します。正解は100点に、続けて正解した数の分(1つ20点、最大200点)を足します。
     * @param {boolean} isCorrect 正解なら true
     * @returns {number} この問題で得た点
     */
    answer(isCorrect) {
      if (!isCorrect) {
        this.combo = 0;
        return 0;
      }
      this.combo++;
      this.maxCombo = Math.max(this.maxCombo, this.combo);
      const gained = 100 + Math.min(this.combo - 1, 10) * 20;
      this.score += gained;
      return gained;
    }
  }

  /**
   * 正答の割合から、ランクを決めます。
   * @param {number} correct 正解の数
   * @param {number} total 問題の数
   * @returns {'S'|'A'|'B'|'C'} 全問正解は S、80%以上は A、50%以上は B、それ未満は C
   */
  function rankOf(correct, total) {
    const rate = total > 0 ? correct / total : 0;
    if (rate >= 1) return 'S';
    if (rate >= 0.8) return 'A';
    if (rate >= 0.5) return 'B';
    return 'C';
  }

  /**
   * 経験値から、レベルと次のレベルまでの進み具合を求めます。
   * 次のレベルに必要な量は、100 から始めて、1つ上がるごとに 50 ずつ増えます。
   * @param {number} xp ためた経験値
   * @returns {{level: number, current: number, need: number}} レベル、今のレベルでためた量、次に必要な量
   */
  function levelOf(xp) {
    let rest = Math.max(0, Math.floor(Number(xp) || 0));
    let level = 1;
    let need = 100;
    while (rest >= need) {
      rest -= need;
      level++;
      need += 50;
    }
    return { level, current: rest, need };
  }

  return { ScoreKeeper, rankOf, levelOf };
});
