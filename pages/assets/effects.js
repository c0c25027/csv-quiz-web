/* 画面の演出(けむり、紙吹雪、揺れ)と、キャラクター「モヤ」の絵。
   学習が主役なので、出題中の演出は上の空の中だけに、0.5秒以内で出します。操作は妨げません。 */
(function () {
  'use strict';

  const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  /**
   * 「モヤ」の絵(SVG)を作ります。間違えた問題を表す、このサイトのためのキャラクターです。
   * @param {number} variant 種類(0〜3)。目と、頭のくせ毛が変わります
   * @returns {string} SVG の文字列
   */
  function moyaSvg(variant = 0) {
    const tuft = [
      '<path d="M60 20c-6-12 8-18 12-8" />',
      '<path d="M50 22c-8-8 0-18 8-12M70 22c8-8 0-18-8-12" />',
      '<path d="M60 20c0-14 14-10 10-2s-14 2-6-8" />',
      '<path d="M48 22l-4-12M60 19V6M72 22l4-12" />'
    ][variant % 4];
    const eyes = [
      '<ellipse cx="45" cy="56" rx="5" ry="7"/><ellipse cx="75" cy="56" rx="5" ry="7"/>',
      '<path class="moya__line" d="M38 54l12 5M82 54l-12 5"/><circle cx="45" cy="60" r="4"/><circle cx="75" cy="60" r="4"/>',
      '<circle cx="45" cy="57" r="7"/><circle cx="75" cy="57" r="4"/>',
      '<path class="moya__line" d="M38 58q7-8 14 0M68 58q7-8 14 0"/>'
    ][variant % 4];
    return `<svg class="moya" viewBox="0 0 120 110" aria-hidden="true" focusable="false">
      <g class="moya__tuft">${tuft}</g>
      <path class="moya__body" d="M30 96c-16 2-26-10-21-23-9-10-2-25 11-25 1-15 17-23 29-16 9-11 28-9 33 4 14-3 25 9 20 21 11 7 9 23-3 27-2 13-18 17-27 9-9 9-29 10-42 3z"/>
      <path class="moya__shine" d="M29 47c3-7 9-10 15-9"/>
      <g class="moya__eyes">${eyes}</g>
      <path class="moya__line moya__mouth" d="M50 74q10-8 20 0"/>
      <g class="moya__cheek"><ellipse cx="34" cy="68" rx="6" ry="3.5"/><ellipse cx="86" cy="68" rx="6" ry="3.5"/></g>
    </svg>`;
  }

  /** 画面いっぱいの透明な層に、粒と文字を描きます。 */
  class EffectsLayer {
    /**
     * @param {Preferences} prefs 演出の設定
     */
    constructor(prefs) {
      this.prefs = prefs;
      this.items = [];
      this.running = false;
      this.canvas = null;
      this.area = null;
    }

    /** 描く場所を、最初に使うときに用意します。 */
    _prepare() {
      if (!this.canvas) {
        this.canvas = document.createElement('canvas');
        this.canvas.className = 'fx-canvas';
        this.canvas.setAttribute('aria-hidden', 'true');
        document.body.appendChild(this.canvas);
        this.g = this.canvas.getContext('2d');
        this.colors = ['--fx-sun', '--fx-coral', '--fx-sky', '--fx-leaf', '--color-highlight', '--color-frame'].map(css);
        this.smoke = [css('--fx-moya'), css('--color-line'), css('--color-surface')];
      }
      const ratio = Math.min(devicePixelRatio || 1, 2);
      if (this.canvas.width !== Math.round(innerWidth * ratio) || this.canvas.height !== Math.round(innerHeight * ratio)) {
        this.canvas.width = Math.round(innerWidth * ratio);
        this.canvas.height = Math.round(innerHeight * ratio);
      }
      this.g.setTransform(ratio, 0, 0, ratio, 0, 0);
    }

    /**
     * 要素の中心の位置を返します。
     * @param {Element} el 要素
     * @returns {{x: number, y: number}} 画面の中の位置
     */
    centerOf(el) {
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }

    /**
     * 粒を足して、動かし始めます。
     * @param {object[]} items 粒(位置 x・y、速さ vx・vy、重さ g、大きさ r、寿命 life、形 shape、色 color)
     */
    _add(items) {
      if (!this.prefs.lively || !items.length) return;
      this._prepare();
      this.items = this.items.concat(items).slice(-300);
      if (!this.running) {
        this.running = true;
        this.last = performance.now();
        requestAnimationFrame(t => this._frame(t));
      }
    }

    /**
     * 粒を1コマ進めて描きます。粒がなくなったら止まります。
     * @param {number} now 今の時刻
     */
    _frame(now) {
      const dt = Math.min(0.05, Math.max(0, (now - this.last) / 1000));
      this.last = now;
      const g = this.g;
      g.clearRect(0, 0, innerWidth, innerHeight);
      g.save();
      if (this.area) {
        // 問題文や選択肢にかからないように、指定された要素の中だけに描きます
        const r = this.area.getBoundingClientRect();
        g.beginPath();
        g.rect(r.left, r.top, r.width, r.height);
        g.clip();
      }
      this.items = this.items.filter(p => (p.age += dt) < p.life);
      for (const p of this.items) {
        if (p.age < 0) continue;
        p.vx *= 1 - p.drag * dt;
        p.vy = p.vy * (1 - p.drag * dt) + p.g * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.spin * dt;
        const k = p.age / p.life;
        g.save();
        g.globalAlpha = p.shape === 'smoke' ? (1 - k) * 0.75 : Math.min(1, (1 - k) * 2.5);
        g.fillStyle = p.color;
        g.translate(p.x, p.y);
        g.rotate(p.rot);
        if (p.shape === 'smoke') {
          g.beginPath();
          g.arc(0, 0, p.r * (0.6 + k * 1.6), 0, 7);
          g.fill();
        } else if (p.shape === 'star') {
          g.beginPath();
          for (let i = 0; i < 10; i++) {
            const r = i % 2 ? p.r * 0.45 : p.r;
            g.lineTo(Math.cos(i * 0.628 - 1.571) * r, Math.sin(i * 0.628 - 1.571) * r);
          }
          g.fill();
        } else {
          g.scale(1, Math.cos(p.age * p.flip));
          g.fillRect(-p.r / 2, -p.r / 3, p.r, p.r * 0.66);
        }
        g.restore();
      }
      g.restore();
      if (this.items.length) {
        requestAnimationFrame(t => this._frame(t));
      } else {
        this.running = false;
        g.clearRect(0, 0, innerWidth, innerHeight);
      }
    }

    /**
     * 粒を1つ作ります。
     * @param {object} o 変えたい項目
     * @returns {object} 粒
     */
    _particle(o) {
      const pick = a => a[Math.floor(Math.random() * a.length)];
      return {
        x: 0, y: 0, vx: 0, vy: 0, g: 900, drag: 1.2, r: 10, age: 0, life: 1.4, rot: Math.random() * 6,
        spin: (Math.random() - 0.5) * 12, flip: 6 + Math.random() * 10, shape: 'paper', color: pick(this.colors || ['#fff']), ...o
      };
    }

    /**
     * 中心から四方に飛び散る粒を作ります。
     * @param {{x: number, y: number}} at 中心
     * @param {number} count 粒の数
     * @param {number} power 飛ぶ速さ
     * @param {number} life 消えるまでの秒数
     * @param {number} delay 始めるまでの秒数
     * @returns {object[]} 粒
     */
    _burst(at, count, power, life, delay = 0) {
      return Array.from({ length: count }, (_, i) => {
        const a = Math.random() * Math.PI * 2;
        const v = power * (0.3 + Math.random() * 0.7);
        return this._particle({
          ...at, vx: Math.cos(a) * v, vy: Math.sin(a) * v - power * 0.3, r: 5 + Math.random() * 7,
          shape: i % 3 ? 'paper' : 'star', life: life * (0.7 + Math.random() * 0.3), age: -delay
        });
      });
    }

    /**
     * 出題中に、モヤが晴れる演出です。空の中だけに描き、0.5秒以内に消えます。
     * @param {Element} sky 描いてよい範囲
     * @param {Element} moya 晴れるモヤ
     */
    clearMoya(sky, moya) {
      if (!this.prefs.lively) return;
      this._prepare();
      this.area = sky;
      const at = this.centerOf(moya);
      const smoke = Array.from({ length: 12 }, (_, i) => {
        const a = (i / 12) * Math.PI * 2;
        return this._particle({
          ...at, vx: Math.cos(a) * 170, vy: Math.sin(a) * 110, g: -60, drag: 2.4, r: 10 + Math.random() * 8,
          shape: 'smoke', life: 0.4, color: this.smoke[i % 3]
        });
      });
      this._add([...smoke, ...this._burst(at, 14, 300, 0.5)]);
    }

    /**
     * 全問正解のお祝いです(結果の画面だけ)。2秒以内に消えます。
     * @param {Element} el 中心にする要素
     */
    celebrate(el) {
      if (!this.prefs.lively) return;
      this._prepare();
      this.area = null;
      const { x, y } = this.centerOf(el);
      this._add([
        ...this._burst({ x, y }, 50, 620, 1.3),
        ...this._burst({ x: innerWidth * 0.25, y: y + 60 }, 30, 480, 1.2, 0.25),
        ...this._burst({ x: innerWidth * 0.75, y: y + 60 }, 30, 480, 1.2, 0.45)
      ]);
    }

    /**
     * 要素に、1回だけ動きを付けます。
     * @param {Element} el 要素
     * @param {string} name 動きのクラスの名前
     */
    once(el, name) {
      if (!this.prefs.lively) return;
      el.classList.remove(name);
      void el.offsetWidth; // 続けて呼ばれたときも、最初から動かすためです
      el.classList.add(name);
      el.addEventListener('animationend', e => { if (e.target === el) el.classList.remove(name); });
    }

    /**
     * 数字を 0 から増やして見せます。
     * @param {Element} el 数字を入れる要素
     * @param {number} value 最後の値
     */
    countUp(el, value) {
      const final = value.toLocaleString('ja-JP');
      if (!this.prefs.lively || value <= 0) {
        el.textContent = final;
        return;
      }
      const begin = performance.now();
      const run = now => {
        const k = Math.min(1, Math.max(0, (now - begin) / 500));
        el.textContent = k === 1 ? final : Math.floor(value * (1 - (1 - k) ** 3)).toLocaleString('ja-JP');
        if (k < 1 && el.isConnected) requestAnimationFrame(run);
      };
      requestAnimationFrame(run);
    }
  }

  window.QuizFx = new EffectsLayer(window.QuizPrefs);
  window.QuizFx.moyaSvg = moyaSvg;
})();
