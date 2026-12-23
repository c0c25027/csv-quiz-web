/* BGM と効果音。音のファイルは使わず、Web Audio API でその場で作ります(曲もこのサイトのための自作です)。 */
(function () {
  'use strict';

  /**
   * 音の高さの番号(60 = 真ん中のド)を、周波数に変えます。
   * @param {number} n 音の番号
   * @returns {number} 周波数(Hz)
   */
  const hz = n => 440 * 2 ** ((n - 69) / 12);

  // 1拍を4つに分けた「16分音符」を1つの単位にします。1小節は16個です。0 は休みです
  const SONGS = {
    // 一覧と設定の画面: ゆっくりした旋律
    home: {
      bpm: 88,
      chords: [[53, 57, 60, 64], [55, 59, 62, 64], [52, 55, 59, 62], [57, 60, 64, 67]],
      lead: [
        [72, 0, 0, 0, 0, 0, 76, 0, 0, 0, 0, 0, 74, 0, 0, 0], [71, 0, 0, 0, 0, 0, 74, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        [67, 0, 0, 0, 0, 0, 71, 0, 0, 0, 0, 0, 74, 0, 0, 0], [72, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
      ]
    },
    // 出題中: 考える邪魔にならないように、旋律と打楽器を入れず、和音だけを静かに続けます
    quiz: {
      bpm: 76,
      chords: [[53, 60, 64, 69], [52, 59, 62, 67], [50, 57, 60, 65], [55, 59, 62, 65]]
    }
  };

  /** BGM と効果音を鳴らします。 */
  class SoundEngine {
    /**
     * @param {Preferences} prefs 音の設定
     */
    constructor(prefs) {
      this.prefs = prefs;
      this.ctx = null;
      this.scene = null;
      this.timer = null;
      this.step = 0;
      this.nextTime = 0;
    }

    /**
     * 音を出す準備をします。ブラウザの決まりで、利用者が画面を押したあとに呼びます。
     * @param {BaseAudioContext} [ctx] 検査で使う録音用の AudioContext
     */
    unlock(ctx) {
      if (!this.prefs.values.sound) return;
      if (!this.ctx) {
        const Context = window.AudioContext || window.webkitAudioContext;
        if (!ctx && !Context) return;
        this.ctx = ctx || new Context();
        // 音が重なっても割れないように、最後に圧縮をかけます
        const limiter = this.ctx.createDynamicsCompressor();
        limiter.threshold.value = -14;
        limiter.ratio.value = 12;
        limiter.connect(this.ctx.destination);
        this.bgmBus = this.ctx.createGain();
        this.seBus = this.ctx.createGain();
        this.bgmBus.connect(limiter);
        this.seBus.connect(limiter);
        this.noise = this._makeNoise();
        this.applyVolume();
        if (this.scene) this._startLoop();
      }
      if (this.ctx.state === 'suspended' && this.ctx.resume) this.ctx.resume();
    }

    /** 設定の音量を反映します。「音を消す」のときは止めます。 */
    applyVolume() {
      if (!this.ctx) return;
      const { sound, bgm, se } = this.prefs.values;
      this.bgmBus.gain.setTargetAtTime(sound ? (bgm / 100) * 0.7 : 0, this.ctx.currentTime, 0.05);
      this.seBus.gain.setTargetAtTime(sound ? (se / 100) * 1.3 : 0, this.ctx.currentTime, 0.02);
      if (!sound) this._stopLoop();
      else if (this.scene && !this.timer) this._startLoop();
    }

    /**
     * 画面に合わせて曲を替えます。
     * @param {'home'|'quiz'|null} scene 曲の名前。null なら止めます
     */
    setScene(scene) {
      if (scene === this.scene) return;
      this.scene = scene;
      this._stopLoop();
      if (scene && this.ctx && this.prefs.values.sound) this._startLoop();
    }

    /** 画面を見ていない間は、音を止めます。 */
    handleVisibility() {
      if (!this.ctx || !this.ctx.suspend) return;
      if (document.hidden) this.ctx.suspend();
      else if (this.prefs.values.sound) this.ctx.resume();
    }

    /** 曲を先頭から鳴らし始めます。 */
    _startLoop() {
      this._stopLoop();
      this.step = 0;
      this.nextTime = this.ctx.currentTime + 0.08;
      this.timer = setInterval(() => this.scheduleUntil(this.ctx.currentTime + 0.3), 60);
    }

    /** 曲を止めます。予約済みの音(最大0.3秒)は鳴り終わります。 */
    _stopLoop() {
      clearInterval(this.timer);
      this.timer = null;
    }

    /**
     * 指定した時刻までの音符を予約します。
     * @param {number} until この時刻まで(秒)
     */
    scheduleUntil(until) {
      const song = SONGS[this.scene];
      if (!song || this.ctx.state === 'suspended') return;
      if (this.nextTime < this.ctx.currentTime - 0.5) this.nextTime = this.ctx.currentTime + 0.05; // 止まっていた間の音をまとめて鳴らさない
      const len = 60 / song.bpm / 4;
      while (this.nextTime < until) {
        this._playStep(song, this.step, this.nextTime, len);
        this.nextTime += len;
        this.step = (this.step + 1) % (song.chords.length * 16);
      }
    }

    /**
     * 16分音符1つ分の、伴奏・低音・旋律を鳴らします。
     * @param {object} song 曲
     * @param {number} step 曲の先頭からの位置
     * @param {number} t 鳴らす時刻
     * @param {number} len 16分音符の長さ(秒)
     */
    _playStep(song, step, t, len) {
      const bar = Math.floor(step / 16);
      const i = step % 16;
      const chord = song.chords[bar];
      const out = this.bgmBus;
      if (i % 4 === 0) this._tone({ t, f: hz(chord[(i / 4) % 4]), d: len * 6, v: 0.2, type: 'triangle', out });
      if (i === 0) this._tone({ t, f: hz(chord[0] - 12), d: len * 14, v: 0.22, type: 'sine', out });
      const n = song.lead ? song.lead[bar][i] : 0;
      if (n) this._tone({ t, f: hz(n), d: len * 7, v: 0.12, type: 'sine', out });
    }

    /**
     * 高さのある音を1つ鳴らします。
     * @param {{t: number, f: number, to?: number, d: number, v: number, type: string, cut?: number, out: AudioNode}} o
     *   時刻、周波数、終わりの周波数、長さ、大きさ、波の形、高い音を削る周波数、出力先
     */
    _tone({ t, f, to, d, v, type, cut, out }) {
      const osc = this.ctx.createOscillator();
      const amp = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(f, t);
      if (to) osc.frequency.exponentialRampToValueAtTime(to, t + d);
      amp.gain.setValueAtTime(0, t);
      amp.gain.linearRampToValueAtTime(v, t + 0.008);
      amp.gain.exponentialRampToValueAtTime(0.0008, t + d);
      let node = osc;
      if (cut) {
        const low = this.ctx.createBiquadFilter();
        low.type = 'lowpass';
        low.frequency.value = cut;
        osc.connect(low);
        node = low;
      }
      node.connect(amp).connect(out);
      osc.start(t);
      osc.stop(t + d + 0.02);
    }

    /**
     * 「シュッ」という音を鳴らします。
     * @param {{t: number, d: number, v: number, freq: number, to?: number, out: AudioNode}} o 時刻、長さ、大きさ、音の明るさ、終わりの明るさ、出力先
     */
    _hiss({ t, d, v, freq, to, out }) {
      const src = this.ctx.createBufferSource();
      const band = this.ctx.createBiquadFilter();
      const amp = this.ctx.createGain();
      src.buffer = this.noise;
      band.type = 'bandpass';
      band.Q.value = 0.8;
      band.frequency.setValueAtTime(freq, t);
      if (to) band.frequency.exponentialRampToValueAtTime(to, t + d);
      amp.gain.setValueAtTime(v, t);
      amp.gain.exponentialRampToValueAtTime(0.0008, t + d);
      src.connect(band).connect(amp).connect(out);
      src.start(t, 0, d + 0.02);
    }

    /**
     * 「シュッ」の元になる雑音を、1.5秒分作ります。
     * @returns {AudioBuffer} 雑音
     */
    _makeNoise() {
      const buf = this.ctx.createBuffer(1, Math.floor(this.ctx.sampleRate * 1.5), this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      return buf;
    }

    /**
     * 効果音を鳴らします。音を消しているときは何もしません。
     * 出題中に鳴る音(correct・wrong)は、0.4秒以内の小さめの音にします。
     * @param {'tap'|'start'|'correct'|'wrong'|'clear'|'finish'} name 効果音の名前
     */
    play(name) {
      if (!this.ctx || !this.prefs.values.sound) return;
      const now = this.ctx.currentTime + 0.01;
      const out = this.seBus;
      const note = (dt, n, d, v, type = 'triangle') => this._tone({ t: now + dt, f: hz(n), d, v, type, out });
      switch (name) {
        case 'tap':
          note(0, 84, 0.05, 0.12);
          break;
        case 'start':
          note(0, 72, 0.18, 0.2);
          note(0.08, 79, 0.24, 0.2);
          break;
        case 'correct':
          this._hiss({ t: now, d: 0.2, v: 0.1, freq: 1200, to: 5000, out });
          note(0, 79, 0.18, 0.24);
          note(0.08, 84, 0.28, 0.24);
          break;
        case 'wrong':
          note(0, 57, 0.16, 0.26);
          note(0.1, 53, 0.26, 0.26);
          break;
        case 'clear': // 全問正解のファンファーレ
          [[0, 72], [0.1, 76], [0.2, 79], [0.36, 84]].forEach(([dt, n]) => {
            note(dt, n, 0.3, 0.24, 'square');
            note(dt, n - 5, 0.3, 0.14);
          });
          [60, 67, 72, 76].forEach(n => note(0.36, n, 1, 0.16));
          break;
        case 'finish':
          [72, 76, 79].forEach((n, i) => note(i * 0.1, n, 0.3, 0.2));
          break;
      }
    }
  }

  window.QuizSound = new SoundEngine(window.QuizPrefs);
  window.QuizSound.Engine = SoundEngine;

  /** 「音を出す/音を消す」ボタンの文字を、今の設定に合わせます。 */
  function updateToggles() {
    const on = window.QuizPrefs.values.sound;
    document.querySelectorAll('[data-sound-toggle]').forEach(btn => {
      btn.textContent = on ? '♪ 音を消す' : '♪ 音を出す';
    });
  }

  window.QuizSound.updateToggles = updateToggles;
  document.addEventListener('click', e => {
    if (e.target.closest('[data-sound-toggle]')) {
      window.QuizPrefs.set({ sound: !window.QuizPrefs.values.sound });
      window.QuizSound.unlock();
      window.QuizSound.applyVolume();
      updateToggles();
    }
    window.QuizSound.unlock();
    if (e.target.closest('.btn:not(.choice-btn):not([data-quiet])')) window.QuizSound.play('tap');
  });
  document.addEventListener('keydown', () => window.QuizSound.unlock());
  updateToggles();
  document.addEventListener('visibilitychange', () => window.QuizSound.handleVisibility());
})();
