/* 紹介ページの体験。1問だけ解いて、間違えるとモヤが育ち、正解すると晴れることを試せます。 */
(function () {
  'use strict';

  const Fx = window.QuizFx;
  const Sound = window.QuizSound;

  /** 1問だけの体験です。 */
  class Demo {
    /**
     * @param {HTMLElement} root 体験の枠
     */
    constructor(root) {
      this.sky = root.querySelector('.sky');
      this.moya = root.querySelector('.sky__moya');
      this.message = root.querySelector('.demo__message');
      this.buttons = Array.from(root.querySelectorAll('[data-answer]'));
      this.moya.innerHTML = Fx.moyaSvg(0);
      this.buttons.forEach(btn => btn.addEventListener('click', () => this.answer(btn)));
    }

    /**
     * 答えたときの反応です。間違えたら、その選択肢だけを消して、もう一度選べるようにします。
     * @param {HTMLButtonElement} btn 押した選択肢
     */
    answer(btn) {
      btn.disabled = true;
      const mark = btn.querySelector('.choice-btn__mark');
      if (btn.dataset.answer === 'no') {
        btn.classList.add('is-wrong');
        mark.textContent = '× 不正解';
        this.moya.classList.add('is-grown');
        this.message.textContent = 'モヤが大きくなりました。間違えた問題は、正解するまで残ります。もう一度どうぞ。';
        Sound.play('wrong');
        Fx.once(this.moya, 'fx-shake');
        return;
      }
      btn.classList.add('is-correct');
      mark.textContent = '✓ 正解';
      this.buttons.forEach(b => { b.disabled = true; });
      this.message.textContent = '✓ 晴れました！ 24時間 × 7日 = 168時間です。自分の問題でも、同じように遊べます。';
      Sound.play('correct');
      Fx.clearMoya(this.sky, this.moya);
      this.moya.classList.add('is-gone');
      this.sky.style.setProperty('--clear', '1');
    }
  }

  document.body.classList.toggle('is-lively', window.QuizPrefs.lively);
  const root = document.getElementById('demo');
  if (root) new Demo(root);
})();
