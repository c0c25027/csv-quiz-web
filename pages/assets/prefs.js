/* 音と演出の設定。問題や成績とは別に、このブラウザの中に残します。 */
(function () {
  'use strict';

  const KEY = 'csv_quiz_prefs_v1';

  /** 音と演出の設定を読み書きします。 */
  class Preferences {
    constructor() {
      this.values = { sound: false, bgm: 30, se: 60, effects: 'full' };
      this.chosen = false;
      try {
        const saved = JSON.parse(localStorage.getItem(KEY));
        if (saved && typeof saved === 'object') {
          this.chosen = true;
          this.values.sound = saved.sound === true;
          for (const k of ['bgm', 'se']) {
            if (Number.isFinite(saved[k])) this.values[k] = Math.min(100, Math.max(0, saved[k]));
          }
          if (saved.effects === 'calm') this.values.effects = 'calm';
        }
      } catch (e) {
        /* 読めないときは、最初の設定を使います */
      }
    }

    /**
     * 設定を変えて保存します。
     * @param {object} changes 変える項目
     */
    set(changes) {
      Object.assign(this.values, changes);
      this.chosen = true;
      try {
        localStorage.setItem(KEY, JSON.stringify(this.values));
      } catch (e) {
        /* 保存できない環境では、開いている間だけ有効です */
      }
    }

    /**
     * 派手な演出を出してよいかを返します。端末で「視差効果を減らす」を選んだ人には出しません。
     * @returns {boolean} 出してよければ true
     */
    get lively() {
      return this.values.effects === 'full' && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    }
  }

  window.QuizPrefs = new Preferences();
})();
