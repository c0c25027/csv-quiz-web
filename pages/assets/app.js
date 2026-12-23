/* CSV Quiz Web アプリ本体(画面の表示、ブラウザへの保存、画面の移動) */
(function () {
  'use strict';

  const Core = window.QuizCore;
  const Samples = window.QuizSamples;
  const Game = window.GameCore;
  const Prefs = window.QuizPrefs;
  const Sound = window.QuizSound;
  const Fx = window.QuizFx;

  /* ========================================================================
     1. ブラウザ保存レイヤー（IndexedDB → localStorage → メモリ）
     ======================================================================== */
  const DB_NAME = 'CsvQuizAppDB';
  const DB_VERSION = 1;
  const LS_KEY = 'csv_quiz_app_state_v1';
  const SAMPLE_NAME = 'サンプル: IT の基礎（10問）';

  const Storage = {
    mode: 'メモリ一時保存',
    db: null,
    state: {
      sets: [],
      history: [],
      askedCycle: {},
      activeSession: null,
      nextHistoryId: 1,
      xp: 0
    },

    async init() {
      try {
        if (typeof indexedDB !== 'undefined') {
          this.db = await new Promise((resolve, reject) => {
            const req = indexedDB.open(DB_NAME, DB_VERSION);
            req.onupgradeneeded = () => {
              const db = req.result;
              if (!db.objectStoreNames.contains('kv')) {
                db.createObjectStore('kv');
              }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          });
          const saved = await this._idbGet('state');
          if (saved && typeof saved === 'object') {
            this._hydrate(saved);
          }
          this.mode = 'IndexedDB';
          return;
        }
      } catch (e) {
        this.db = null;
      }

      try {
        const raw = localStorage.getItem(LS_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            this._hydrate(parsed);
          }
        }
        localStorage.setItem('__quiz_test__', '1');
        localStorage.removeItem('__quiz_test__');
        this.mode = 'localStorage';
        return;
      } catch (e) {
        this.mode = 'メモリ一時保存';
      }
    },

    _hydrate(saved) {
      const sets = Array.isArray(saved.sets) ? saved.sets : [];
      const history = Array.isArray(saved.history) ? saved.history : [];
      const maxId = history.reduce((m, h) => Math.max(m, Number(h.id) || 0), 0);
      this.state = {
        sets,
        history,
        askedCycle: saved.askedCycle && typeof saved.askedCycle === 'object' ? saved.askedCycle : {},
        activeSession: saved.activeSession || null,
        nextHistoryId: Math.max(Number(saved.nextHistoryId) || 1, Math.floor(maxId) + 1),
        xp: Math.max(0, Math.floor(Number(saved.xp) || 0))
      };
    },

    _idbGet(key) {
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction('kv', 'readonly');
        const req = tx.objectStore('kv').get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    },

    _idbSet(key, val) {
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction('kv', 'readwrite');
        tx.objectStore('kv').put(val, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },

    async save() {
      if (this.mode === 'IndexedDB' && this.db) {
        try {
          await this._idbSet('state', this.state);
          return;
        } catch (e) {
          /* fallback */
        }
      }
      try {
        localStorage.setItem(LS_KEY, JSON.stringify(this.state));
      } catch (e) {
        /* memory only */
      }
    }
  };

  /* ========================================================================
     2. UI 状態とユーティリティ
     ======================================================================== */
  let currentView = 'home';
  let selectedSetId = null;
  let selectedCount = 10;
  let currentSession = null;
  let answeredCurrent = false;
  let lastFinishedSession = null;

  const $ = id => document.getElementById(id);

  function genId() {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
    return 'id_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 9);
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
  }

  /**
   * 表示する画面を切り替え、先頭に送ります。
   * @param {'home'|'setup'|'quiz'|'result'} name 画面の名前
   */
  function switchView(name) {
    currentView = name;
    $('viewHome').classList.toggle('hidden', name !== 'home');
    $('viewSetup').classList.toggle('hidden', name !== 'setup');
    $('viewQuiz').classList.toggle('hidden', name !== 'quiz');
    $('viewResult').classList.toggle('hidden', name !== 'result');
    document.body.classList.toggle('is-playing', name === 'quiz');
    Sound.setScene({ home: 'home', setup: 'home', quiz: 'quiz', result: null }[name]);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  /**
   * 画面を切り替え、ブラウザの履歴にも記録します。「戻る」で1つ前の画面に戻れるようにするためです。
   * @param {'home'|'setup'|'quiz'|'result'} name 画面の名前
   * @param {boolean} replace true なら、今の履歴を置き換えます(出題→結果のように、戻り先を増やさないとき)
   */
  function goView(name, replace = false) {
    const depth = (history.state && history.state.depth) || 0;
    if (replace) history.replaceState({ view: name, depth }, '');
    else history.pushState({ view: name, depth: depth + 1 }, '');
    switchView(name);
  }

  /**
   * 問題セットの一覧に戻ります。履歴も、一覧を開いた所まで戻します(実際の表示は handlePopState が行います)。
   */
  function goHome() {
    const depth = (history.state && history.state.depth) || 0;
    if (depth > 0) {
      history.go(-depth);
    } else {
      renderHome();
      switchView('home');
    }
  }

  /**
   * ブラウザの「戻る」「進む」に合わせて、画面を切り替えます。
   * 出題中に離れるときは、進み具合を保存します。
   * @param {PopStateEvent} e 履歴の移動
   */
  async function handlePopState(e) {
    closeAllModals();
    if (currentView === 'quiz' && currentSession) await suspendQuiz();

    const view = (e.state && e.state.view) || 'home';
    const setObj = Storage.state.sets.find(x => x.id === selectedSetId);
    if (view === 'setup' && setObj) {
      renderSetup(setObj);
      switchView('setup');
    } else if (view === 'result' && lastFinishedSession) {
      renderResult();
      switchView('result');
    } else if (view === 'quiz' && hasResumableSession()) {
      resumeSession();
      switchView('quiz');
    } else {
      renderHome();
      switchView('home');
    }
  }

  function formatDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${mm}/${dd} ${hh}:${mi}`;
  }

  const MODAL_IDS = ['dialogModal', 'mergeModal', 'backupModal', 'prefsModal', 'titleModal'];
  let modalOpener = null;

  /**
   * 確認画面などが開いているかを返します。
   * @returns {boolean} 1つでも開いていれば true
   */
  function isAnyModalOpen() {
    return MODAL_IDS.some(id => $(id).classList.contains('open'));
  }

  /**
   * モーダルを開きます。背面を操作できないようにし、フォーカスを中に移します。
   * @param {string} id モーダルの id
   * @param {HTMLElement} focusEl 最初にフォーカスを置く要素
   */
  function openModal(id, focusEl) {
    if (!isAnyModalOpen()) modalOpener = document.activeElement;
    $('appShell').inert = true;
    $(id).classList.add('open');
    focusEl.focus();
  }

  /**
   * モーダルを閉じます。ほかに開いているものがなければ、開く前の場所にフォーカスを戻します。
   * @param {string} id モーダルの id
   */
  function closeModal(id) {
    $(id).classList.remove('open');
    if (isAnyModalOpen()) return;
    $('appShell').inert = false;
    if (modalOpener && modalOpener.isConnected) modalOpener.focus();
    modalOpener = null;
  }

  /** 開いているモーダルを、すべて取り消しとして閉じます。 */
  function closeAllModals() {
    if ($('dialogModal').classList.contains('open')) closeDialog({ confirmed: false });
    MODAL_IDS.forEach(id => { if ($(id).classList.contains('open')) closeModal(id); });
  }

  /**
   * Tab キーの移動を、開いているモーダルの中だけで循環させます。
   * @param {KeyboardEvent} e Tab キーの入力
   */
  function trapFocus(e) {
    const id = MODAL_IDS.find(x => $(x).classList.contains('open'));
    if (!id) return;
    const items = Array.from($(id).querySelectorAll('button, input, select')).filter(el => el.offsetParent !== null);
    const i = items.indexOf(document.activeElement);
    e.preventDefault();
    items[(i + (e.shiftKey ? -1 : 1) + items.length) % items.length].focus();
  }

  /* ── 汎用モーダル（最前面制御・二重起動ガード付き） ── */
  let dialogResolver = null;
  function openDialog({ title, message, inputLabel = null, defaultValue = '', confirmText = '実行する', danger = false }) {
    if (dialogResolver) {
      dialogResolver({ confirmed: false });
      dialogResolver = null;
    }
    $('dialogTitle').textContent = title;
    $('dialogMessage').textContent = message;
    const inputWrap = $('dialogInputWrap');
    const input = $('dialogInput');
    if (inputLabel) {
      inputWrap.classList.remove('hidden');
      $('dialogInputLabel').textContent = inputLabel;
      input.value = defaultValue;
    } else {
      inputWrap.classList.add('hidden');
      input.value = '';
    }
    const btn = $('dialogConfirmBtn');
    btn.textContent = confirmText;
    btn.className = danger ? 'btn btn--danger' : 'btn btn--primary';
    openModal('dialogModal', inputLabel ? input : $('dialogCancelBtn'));

    return new Promise(resolve => {
      dialogResolver = resolve;
    });
  }

  function closeDialog(result) {
    closeModal('dialogModal');
    if (dialogResolver) {
      const fn = dialogResolver;
      dialogResolver = null;
      fn(result);
    }
  }

  /* ========================================================================
     3. 各画面の描画
     ======================================================================== */
  /** レベルと、残っているモヤ(最近間違えた問題)の数を表示します。 */
  function renderPlayer() {
    const { level, current, need } = Game.levelOf(Storage.state.xp);
    const moya = Storage.state.sets.reduce(
      (sum, s) => sum + Core.computeSetStats(s, Storage.state.history, Storage.state.askedCycle).wrong, 0);
    $('playerLevel').textContent = String(level);
    $('playerMoya').textContent = moya > 0
      ? `モヤが ${moya} 体残っています（最近間違えた問題）`
      : 'モヤは残っていません';
    $('playerBar').style.width = `${(current / need) * 100}%`;
    $('playerXp').textContent = `次のレベルまで あと ${need - current}（1問正解で 10 以上たまります）`;
  }

  /**
   * モヤを並べた要素を作ります。多いときは8体までにします。
   * @param {number} count モヤの数
   * @returns {string} HTML の文字列
   */
  function moyaRow(count) {
    return Array.from({ length: Math.min(count, 8) }, (_, i) => Fx.moyaSvg(i)).join('');
  }

  function renderHome() {
    const sess = Storage.state.activeSession;
    const banner = $('resumeBanner');
    if (sess && Array.isArray(sess.questions) && sess.currentIdx < sess.questions.length) {
      banner.classList.remove('hidden');
      banner.className = sess.isRetry ? 'notice notice--danger' : 'notice notice--warn';
      if (sess.isRetry && sess.currentIdx === 0) {
        $('resumeTitle').textContent = `復習待ち: 間違えた問題の再挑戦が残っています（${sess.setName}）`;
        $('resumeDesc').textContent = `残り ${sess.questions.length} 問 / 保存日時 ${formatDate(sess.savedAt)}`;
        $('resumeStartBtn').textContent = '再挑戦する';
      } else {
        $('resumeTitle').textContent = `中断中: 前回の続きがあります（${sess.setName}）`;
        $('resumeDesc').textContent = `第 ${sess.currentIdx + 1} 問 / 全 ${sess.questions.length} 問（正解 ${sess.correctCount} 問）`;
        $('resumeStartBtn').textContent = '続きを解く';
      }
    } else {
      banner.classList.add('hidden');
    }

    const sets = Storage.state.sets;
    renderPlayer();
    $('setCountLabel').textContent = `${sets.length} 件`;
    const listEl = $('setList');
    listEl.innerHTML = '';

    if (sets.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = '問題セットがありません。下の「CSV を読み込む」から、問題を追加してください。';
      listEl.appendChild(empty);
      return;
    }

    for (const s of sets) {
      const st = Core.computeSetStats(s, Storage.state.history, Storage.state.askedCycle);
      const item = document.createElement('div');
      item.className = 'set-item';

      const top = document.createElement('div');
      top.className = 'set-item__top';

      const nameEl = document.createElement('h3');
      nameEl.className = 'set-item__name';
      nameEl.textContent = s.name;

      const playBtn = document.createElement('button');
      playBtn.type = 'button';
      playBtn.className = 'btn btn--primary';
      playBtn.textContent = '問題を解く';
      playBtn.addEventListener('click', () => openSetup(s.id));

      top.append(nameEl, playBtn);

      const meta = document.createElement('div');
      meta.className = 'set-item__meta';

      const m1 = document.createElement('span');
      m1.textContent = `全 ${st.total} 問`;
      const m2 = document.createElement('span');
      m2.textContent = `正答率 ${st.rate}%（${st.correct}/${st.total}）`;
      const m3 = document.createElement('span');
      m3.textContent = `回答済 ${st.answered} 問`;
      meta.append(m1, m2, m3);

      if (st.wrong > 0) {
        const wrongBadge = document.createElement('span');
        wrongBadge.className = 'badge badge--danger';
        wrongBadge.textContent = `要復習 ${st.wrong} 問`;
        meta.appendChild(wrongBadge);
      } else if (st.answered === st.total && st.total > 0) {
        const okBadge = document.createElement('span');
        okBadge.className = 'badge badge--ok';
        okBadge.textContent = '✓ 全問正解';
        meta.appendChild(okBadge);
      }

      const track = document.createElement('div');
      track.className = 'progress-track';
      track.setAttribute('aria-hidden', 'true');
      const fill = document.createElement('div');
      fill.className = 'progress-fill';
      fill.style.width = `${st.rate}%`;
      track.appendChild(fill);

      const actions = document.createElement('div');
      actions.className = 'set-item__actions';

      const renameBtn = document.createElement('button');
      renameBtn.type = 'button';
      renameBtn.className = 'btn btn--ghost btn--sm';
      renameBtn.textContent = '名前を変える';
      renameBtn.addEventListener('click', () => handleRenameSet(s.id));

      const dlBtn = document.createElement('button');
      dlBtn.type = 'button';
      dlBtn.className = 'btn btn--ghost btn--sm';
      dlBtn.textContent = 'CSVを保存する';
      dlBtn.addEventListener('click', () => downloadCsv(`${s.name}.csv`, s.rawCsv));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn--danger btn--sm';
      delBtn.textContent = '削除する';
      delBtn.addEventListener('click', () => handleDeleteSet(s.id));

      actions.append(renameBtn, dlBtn, delBtn);
      item.append(top, meta, track);
      if (st.wrong > 0) {
        const row = document.createElement('div');
        row.className = 'cluster set-item__moya';
        const icons = document.createElement('div');
        icons.className = 'moya-row';
        icons.innerHTML = moyaRow(Math.min(st.wrong, 5)); // 決まった絵だけを入れます(利用者の文字は入りません)
        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'btn';
        clearBtn.dataset.quiet = '';
        clearBtn.textContent = `モヤを晴らす（${st.wrong}問）`;
        clearBtn.addEventListener('click', () => startMoyaQuiz(s.id));
        row.append(icons, clearBtn);
        item.append(row);
      }
      item.append(actions);
      listEl.appendChild(item);
    }
  }

  /**
   * 出題設定の画面を開きます。
   * @param {string} setId 問題セットの id
   * @param {boolean} replace true なら、今の画面と入れ替えます(「戻る」の行き先を増やしません)
   */
  function openSetup(setId, replace = false) {
    const setObj = Storage.state.sets.find(s => s.id === setId);
    if (!setObj) return;
    selectedSetId = setId;
    renderSetup(setObj);
    goView('setup', replace);
  }

  function renderSetup(setObj) {
    const st = Core.computeSetStats(setObj, Storage.state.history, Storage.state.askedCycle);
    $('setupSetName').textContent = setObj.name;
    $('statCorrectRate').textContent = `${st.rate}%`;
    $('statCorrectSub').textContent = `${st.correct} / ${st.total} 問`;
    $('statAnswered').textContent = String(st.answered);
    $('statAnsweredSub').textContent = `${st.answered} / ${st.total} 問`;
    $('statWrong').textContent = String(st.wrong);
    $('countRecentWrongBtn').textContent = `最近間違えた問題（${st.wrong}問）`;

    const remainingCycle = Math.max(0, st.total - st.askedCount);
    $('cycleInfoText').textContent = remainingCycle > 0
      ? `出題サイクル: 未出題 残り ${remainingCycle} 問`
      : '出題サイクル: 全問1周済み（次回リセットされます）';

    const wrongBtn = $('countRecentWrongBtn');
    wrongBtn.disabled = st.wrong === 0;
    if (selectedCount === -2 && st.wrong === 0) {
      selectedCount = 10;
    }

    document.querySelectorAll('#countOptions [data-count]').forEach(btn => {
      const isSelected = Number(btn.dataset.count) === selectedCount;
      btn.setAttribute('aria-pressed', String(isSelected));
    });
  }

  /**
   * 一覧から直接、最近間違えた問題だけの出題を始めます。出題数の選択は変えません。
   * @param {string} setId 問題セットの id
   */
  async function startMoyaQuiz(setId) {
    const before = selectedCount;
    selectedSetId = setId;
    selectedCount = -2;
    await startNewQuiz();
    selectedCount = before;
  }

  /** 出題画面を開くときの音です。すぐに読み始められるように、画面の演出は付けません。 */
  function playOpening() {
    Sound.play('start');
  }

  /**
   * 出題画面の空・コンボ・得点を、今の状態に合わせます。
   */
  function renderStage() {
    const sess = currentSession;
    $('stage').style.setProperty('--clear', String(sess.correctCount / sess.questions.length));
    $('hudCombo').firstElementChild.textContent = String(sess.combo || 0);
    $('hudCombo').classList.toggle('is-hot', (sess.combo || 0) >= 3);
    $('hudScore').textContent = (sess.score || 0).toLocaleString('ja-JP');
  }

  /**
   * 正誤に合わせて、短い音と演出を出します。
   * 学習の邪魔にならないように、上の空の中だけに出し、0.5秒以内で終えます。操作は待たせません。
   * @param {boolean} isCorrect 正解なら true
   */
  function playAnswer(isCorrect) {
    const moya = $('stageMoya');
    renderStage();
    Sound.play(isCorrect ? 'correct' : 'wrong');
    if (isCorrect) {
      Fx.clearMoya($('stage'), moya);
      moya.classList.add('is-gone');
    } else {
      Fx.once(moya, 'fx-shake');
      moya.classList.add('is-grown');
    }
  }

  async function startNewQuiz() {
    const setObj = Storage.state.sets.find(s => s.id === selectedSetId);
    if (!setObj) return;

    let questions = [];
    let isRetry = false;

    if (selectedCount === -2) {
      const latest = Core.getLatestAnswersMap(Storage.state.history, setObj.id);
      const wrongIdxSet = new Set();
      for (const [idx, ok] of latest.entries()) {
        if (!ok) wrongIdxSet.add(idx);
      }
      questions = Core.shuffle(setObj.questions.filter(q => wrongIdxSet.has(q.index)));
      if (questions.length === 0) {
        showToast('最近間違えた問題はありません。');
        return;
      }
      isRetry = true;
    } else {
      const askedList = Storage.state.askedCycle[setObj.id] || [];
      const { selected, resetHappened } = Core.selectQuestionsCycled(
        setObj.questions,
        selectedCount,
        new Set(askedList)
      );
      if (selected.length === 0) {
        showToast('出題できる問題がありません。');
        return;
      }
      const nextAsked = resetHappened ? new Set() : new Set(askedList);
      for (const q of selected) nextAsked.add(q.index);
      Storage.state.askedCycle[setObj.id] = Array.from(nextAsked);
      questions = selected;
      if (resetHappened) showToast('全問を1周したため、出題サイクルをリセットしました。');
    }

    currentSession = {
      setId: setObj.id,
      setName: setObj.name,
      questions,
      currentIdx: 0,
      correctCount: 0,
      wrongIndices: [],
      answersLog: [],
      isRetry,
      savedAt: new Date().toISOString()
    };
    Storage.state.activeSession = currentSession;
    await Storage.save();

    renderQuestion();
    goView('quiz');
    playOpening();
  }

  /**
   * 再開できる記録があるかを返します。
   * @returns {boolean} 再開できるなら true
   */
  function hasResumableSession() {
    const sess = Storage.state.activeSession;
    return Boolean(sess && Array.isArray(sess.questions) && sess.currentIdx < sess.questions.length);
  }

  /** 保存してある続きから、出題を始める準備をします(画面は切り替えません)。 */
  function resumeSession() {
    currentSession = Storage.state.activeSession;
    selectedSetId = currentSession.setId;
    renderQuestion();
  }

  /** 「続きを解く」を押したときに、出題画面を開きます。 */
  function resumeSavedSession() {
    if (!hasResumableSession()) {
      showToast('再開できる続きがありません。');
      return;
    }
    resumeSession();
    goView('quiz');
    playOpening();
  }

  function renderQuestion() {
    answeredCurrent = false;
    const sess = currentSession;
    const q = sess.questions[sess.currentIdx];
    const total = sess.questions.length;
    const num = sess.currentIdx + 1;

    $('quizSetLabel').textContent = sess.setName;
    $('quizProgressText').textContent = `第 ${num} 問 / 全 ${total} 問（正解 ${sess.correctCount}）`;
    $('quizProgressBar').style.width = `${((num - 1) / total) * 100}%`;

    const modeBadge = $('quizModeBadge');
    if (sess.isRetry) {
      modeBadge.textContent = '復習モード';
      modeBadge.className = 'badge badge--danger';
    } else {
      modeBadge.className = 'badge hidden';
    }

    const groupBadge = $('quizGroupBadge');
    if (q.group > 0) {
      groupBadge.textContent = `グループ ${q.group} 連問`;
      groupBadge.classList.remove('hidden');
    } else {
      groupBadge.classList.add('hidden');
    }

    $('questionText').textContent = q.quiz;

    const moya = $('stageMoya');
    moya.className = 'sky__moya';
    moya.innerHTML = Fx.moyaSvg(Math.abs(q.index));
    renderStage();

    const list = $('choicesList');
    list.innerHTML = '';
    q.choices.forEach((choiceText, i) => {
      const choiceNum = i + 1;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn choice-btn';
      btn.dataset.choice = String(choiceNum);

      const badge = document.createElement('span');
      badge.className = 'choice-btn__num';
      badge.textContent = String(choiceNum);

      const label = document.createElement('span');
      label.textContent = choiceText;

      const mark = document.createElement('span');
      mark.className = 'choice-btn__mark';
      mark.textContent = '';

      btn.append(badge, label, mark);
      btn.addEventListener('click', () => handleAnswer(choiceNum));
      list.appendChild(btn);
    });

    $('feedbackBox').classList.add('hidden');
    $('nextQuestionBtn').textContent = num < total ? '次の問題へ進む' : '結果を見る';
    $('nextQuestionBtn').classList.add('hidden'); // 答えるまでは進めません(handleAnswer で出します)
  }

  async function handleAnswer(choiceNum) {
    if (answeredCurrent || !currentSession) return;
    answeredCurrent = true;

    const sess = currentSession;
    const q = sess.questions[sess.currentIdx];
    const isCorrect = choiceNum === q.answer;

    if (isCorrect) {
      sess.correctCount++;
    } else {
      sess.wrongIndices.push(sess.currentIdx);
    }
    const keeper = new Game.ScoreKeeper(sess);
    const gained = keeper.answer(isCorrect);
    Object.assign(sess, { score: keeper.score, combo: keeper.combo, maxCombo: keeper.maxCombo });
    sess.startXp = sess.startXp ?? Storage.state.xp;
    Storage.state.xp += gained / 10;

    sess.answersLog.push({
      quiz: q.quiz,
      choices: q.choices,
      selected: choiceNum,
      answer: q.answer,
      instruction: q.instruction,
      isCorrect
    });

    Storage.state.history.push({
      id: Storage.state.nextHistoryId++,
      setId: sess.setId,
      quizIndex: q.index,
      isCorrect,
      answeredAt: new Date().toISOString()
    });

    document.querySelectorAll('#choicesList .choice-btn').forEach(btn => {
      const num = Number(btn.dataset.choice);
      const mark = btn.querySelector('.choice-btn__mark');
      btn.disabled = true;
      if (num === q.answer) {
        btn.classList.add('is-correct');
        if (mark) mark.textContent = '✓ 正解';
      } else if (num === choiceNum && !isCorrect) {
        btn.classList.add('is-wrong');
        if (mark) mark.textContent = '× 選択';
      }
    });

    const fb = $('feedbackBox');
    fb.className = 'notice ' + (isCorrect ? 'notice--ok' : 'notice--danger');
    $('feedbackHeading').textContent = isCorrect ? '✓ 正解です' : '× 不正解です';
    $('feedbackCorrectAnswer').textContent = isCorrect
      ? `正解: 「${q.choices[q.answer - 1]}」（${q.answer} 番）`
      : `正解は「${q.choices[q.answer - 1]}」（${q.answer} 番）です。`;

    const instEl = $('feedbackInstruction');
    if (q.instruction) {
      instEl.textContent = `解説: ${q.instruction}`;
      instEl.classList.remove('hidden');
    } else {
      instEl.classList.add('hidden');
    }

    // 答えたら必ず出します。タッチだけの端末では、このボタンが次へ進む唯一の方法です
    const nextBtn = $('nextQuestionBtn');
    nextBtn.classList.remove('hidden');
    nextBtn.focus({ preventScroll: true });
    nextBtn.scrollIntoView({ block: 'nearest' });
    playAnswer(isCorrect); // 画面を送った後の位置で出します

    const nextIdx = sess.currentIdx + 1;
    if (nextIdx < sess.questions.length) {
      Storage.state.activeSession = {
        ...sess,
        currentIdx: nextIdx,
        savedAt: new Date().toISOString()
      };
    } else if (sess.wrongIndices.length > 0) {
      const wrongQs = sess.wrongIndices.map(i => sess.questions[i]);
      Storage.state.activeSession = {
        setId: sess.setId,
        setName: sess.setName,
        questions: wrongQs,
        currentIdx: 0,
        correctCount: 0,
        wrongIndices: [],
        answersLog: [],
        isRetry: true,
        savedAt: new Date().toISOString()
      };
    } else {
      Storage.state.activeSession = null;
    }

    $('quizProgressBar').style.width = `${(nextIdx / sess.questions.length) * 100}%`;
    await Storage.save();
  }

  function goNextQuestion() {
    if (!answeredCurrent || !currentSession) return;
    const sess = currentSession;
    sess.currentIdx++;
    if (sess.currentIdx < sess.questions.length) {
      renderQuestion();
      window.scrollTo({ top: 0, behavior: 'instant' });
      Sound.play('tap');
      $('questionText').focus({ preventScroll: true });
    } else {
      lastFinishedSession = sess;
      currentSession = null;
      sess.endXp = Storage.state.xp;
      goView('result', true);
      renderResult(true);
    }
  }

  /** 出題を止め、続きから再開できるように保存します。 */
  async function suspendQuiz() {
    if (!answeredCurrent) {
      Storage.state.activeSession = {
        ...currentSession,
        savedAt: new Date().toISOString()
      };
    }
    currentSession = null;
    await Storage.save();
    showToast('進み具合を保存しました。一覧から続きを解けます。');
  }

  /**
   * 結果の画面の、ランク・得点・残ったモヤを表示します。
   * @param {boolean} celebrate true なら、音と演出を付けます(「戻る」で開き直したときは付けません)
   */
  function renderGameResult(celebrate) {
    const sess = lastFinishedSession;
    const total = sess.questions.length;
    const left = sess.wrongIndices.length;
    const rank = Game.rankOf(sess.correctCount, total);
    const before = Game.levelOf(sess.startXp ?? Storage.state.xp).level;
    const after = Game.levelOf(sess.endXp ?? Storage.state.xp).level;

    $('resultSky').style.setProperty('--clear', String(sess.correctCount / total));
    $('resultRank').textContent = rank;
    $('resultRank').className = `rank rank--${rank}`;
    $('resultRankText').textContent = rank;
    $('resultMoya').innerHTML = moyaRow(left);
    $('resultMessage').textContent = left === 0 ? '快晴です！ モヤをぜんぶ晴らしました。' : `モヤが ${left} 体残っています。今のうちに晴らしましょう。`;
    $('resultMaxCombo').textContent = String(sess.maxCombo || 0);
    $('resultLevel').textContent = after > before ? `${before} → ${after}` : String(after);
    $('resultGameScore').textContent = (sess.score || 0).toLocaleString('ja-JP');
    if (!celebrate) return;

    // お祝いは、この画面だけで、2秒以内に終えます
    Fx.countUp($('resultGameScore'), sess.score || 0);
    Fx.once($('resultRank'), 'fx-stamp');
    Sound.play(left === 0 ? 'clear' : 'finish');
    if (left === 0) Fx.celebrate($('resultRank'));
  }

  /**
   * 結果の画面を表示します。
   * @param {boolean} celebrate true なら、音と演出を付けます
   */
  function renderResult(celebrate = false) {
    const sess = lastFinishedSession;
    if (!sess) return;
    const total = sess.questions.length;
    const rate = total > 0 ? Math.round((sess.correctCount / total) * 100) : 0;

    $('resultSetLabel').textContent = sess.setName + (sess.isRetry ? '（復習モード）' : '');
    $('resultScoreText').textContent = `${sess.correctCount} / ${total}`;
    $('resultRateText').textContent = `正答率 ${rate}%`;

    const retryBtn = $('retryWrongBtn');
    if (sess.wrongIndices.length > 0) {
      retryBtn.classList.remove('hidden');
      retryBtn.textContent = `間違えた問題に再挑戦する（${sess.wrongIndices.length}問）`;
    } else {
      retryBtn.classList.add('hidden');
    }

    $('filterWrongOnly').checked = false;
    renderReviewList();
    renderGameResult(celebrate);
  }

  function renderReviewList() {
    const sess = lastFinishedSession;
    if (!sess) return;
    const wrongOnly = $('filterWrongOnly').checked;
    const items = wrongOnly ? sess.answersLog.filter(x => !x.isCorrect) : sess.answersLog;

    const wrap = $('reviewList');
    wrap.innerHTML = '';
    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = wrongOnly ? '間違えた問題はありません。' : '履歴がありません。';
      wrap.appendChild(empty);
      return;
    }

    items.forEach((log, idx) => {
      const div = document.createElement('div');
      div.className = 'review-item';

      const qEl = document.createElement('div');
      qEl.className = 'review-item__q' + (log.isCorrect ? '' : ' review-item__q--wrong');
      qEl.textContent = `${log.isCorrect ? '✓ 正解' : '× 不正解'}  ${idx + 1}. ${log.quiz}`;

      const ansEl = document.createElement('div');
      ansEl.className = 'review-item__ans';
      const selText = log.choices[log.selected - 1] || '';
      const corText = log.choices[log.answer - 1] || '';
      ansEl.textContent = log.isCorrect
        ? `回答: 「${corText}」（${log.answer} 番）`
        : `あなたの回答: 「${selText}」（${log.selected} 番） ／ 正解: 「${corText}」（${log.answer} 番）`;

      div.append(qEl, ansEl);

      if (log.instruction) {
        const expEl = document.createElement('div');
        expEl.className = 'review-item__exp';
        expEl.textContent = `解説: ${log.instruction}`;
        div.appendChild(expEl);
      }
      wrap.appendChild(div);
    });
  }

  async function startRetryWrong() {
    const sess = lastFinishedSession;
    if (!sess || sess.wrongIndices.length === 0) return;
    const wrongQs = Core.shuffle(sess.wrongIndices.map(i => sess.questions[i]));
    currentSession = {
      setId: sess.setId,
      setName: sess.setName,
      questions: wrongQs,
      currentIdx: 0,
      correctCount: 0,
      wrongIndices: [],
      answersLog: [],
      isRetry: true,
      savedAt: new Date().toISOString()
    };
    Storage.state.activeSession = currentSession;
    await Storage.save();
    renderQuestion();
    goView('quiz', true);
    playOpening();
  }

  /* ========================================================================
     4. CSV アップロード・セット管理・バックアップ
     ======================================================================== */
  async function addCsvSet(defaultName, content, askName = true) {
    const { questions, skipped, reindexed } = Core.parseQuizCsv(content);
    if (questions.length === 0) {
      showToast('読み込める問題がありませんでした。1行目の列名と、選択肢が2つ以上あることを確かめてください。');
      return;
    }

    let name = defaultName.trim() || '新しいクイズ';
    if (askName) {
      const notes = [];
      if (skipped > 0) notes.push(`形式の合わない ${skipped} 行は読み飛ばし`);
      if (reindexed > 0) notes.push(`重複した index の ${reindexed} 問を振り直し`);
      const suffix = notes.length ? `（${notes.join('・')}）` : '';
      const res = await openDialog({
        title: '問題セットを登録する',
        message: `${questions.length} 問を読み取りました${suffix}。セット名を付けて登録してください。`,
        inputLabel: 'セット名',
        defaultValue: name,
        confirmText: '登録する'
      });
      if (!res || !res.confirmed) return;
      name = (res.value || '').trim() || name;
    }

    const existing = Storage.state.sets.find(s => s.name === name);
    if (existing) {
      if (askName) {
        const ow = await openDialog({
          title: '同名のセットが存在します',
          message: `「${name}」を上書きしますか。回答履歴は残り、中断中の続きは消えます。`,
          confirmText: '上書きする'
        });
        if (!ow || !ow.confirmed) return;
        existing.rawCsv = Core.questionsToCsv(questions);
        existing.questions = questions;
        if (Storage.state.activeSession && Storage.state.activeSession.setId === existing.id) {
          Storage.state.activeSession = null;
        }
        await Storage.save();
        renderHome();
        showToast(`「${name}」を更新しました（${questions.length}問）。`);
        return;
      } else {
        showToast(`「${name}」は既に登録されています。`);
        return;
      }
    }

    Storage.state.sets.unshift({
      id: genId(),
      name,
      rawCsv: Core.questionsToCsv(questions),
      questions,
      createdAt: new Date().toISOString()
    });
    await Storage.save();
    renderHome();
    showToast(`「${name}」を登録しました（${questions.length}問）。`);
  }

  async function handleFileUpload(file) {
    if (!file) return;
    const baseName = file.name.replace(/\.csv$/i, '');
    const buf = await file.arrayBuffer();
    const text = Core.decodeCsvBuffer(buf);
    await addCsvSet(baseName, text, true);
  }

  async function handleRenameSet(setId) {
    const setObj = Storage.state.sets.find(s => s.id === setId);
    if (!setObj) return;
    const res = await openDialog({
      title: 'セット名を変更する',
      message: '新しいセット名を入力してください。',
      inputLabel: 'セット名',
      defaultValue: setObj.name,
      confirmText: '変更する'
    });
    if (!res || !res.confirmed) return;
    const newName = (res.value || '').trim();
    if (!newName || newName === setObj.name) return;
    if (Storage.state.sets.some(s => s.id !== setId && s.name === newName)) {
      showToast('同じ名前のセットが既に存在します。');
      return;
    }
    setObj.name = newName;
    if (Storage.state.activeSession && Storage.state.activeSession.setId === setId) {
      Storage.state.activeSession.setName = newName;
    }
    await Storage.save();
    renderHome();
    showToast(`「${newName}」に変更しました。`);
  }

  async function handleDeleteSet(setId) {
    const setObj = Storage.state.sets.find(s => s.id === setId);
    if (!setObj) return;
    const res = await openDialog({
      title: '問題セットを削除する',
      message: `「${setObj.name}」とこのセットの回答履歴を削除します。よろしいですか。`,
      confirmText: '削除する',
      danger: true
    });
    if (!res || !res.confirmed) return;

    Storage.state.sets = Storage.state.sets.filter(s => s.id !== setId);
    Storage.state.history = Storage.state.history.filter(h => h.setId !== setId);
    delete Storage.state.askedCycle[setId];
    if (Storage.state.activeSession && Storage.state.activeSession.setId === setId) {
      Storage.state.activeSession = null;
    }
    await Storage.save();
    renderHome();
    showToast(`「${setObj.name}」を削除しました。`);
  }

  async function handleResetSetHistory() {
    const setObj = Storage.state.sets.find(s => s.id === selectedSetId);
    if (!setObj) return;
    const res = await openDialog({
      title: '記録をリセットする',
      message: `「${setObj.name}」の回答履歴と出題サイクルをすべてリセットします。よろしいですか。`,
      confirmText: 'リセットする',
      danger: true
    });
    if (!res || !res.confirmed) return;

    Storage.state.history = Storage.state.history.filter(h => h.setId !== setObj.id);
    delete Storage.state.askedCycle[setObj.id];
    if (Storage.state.activeSession && Storage.state.activeSession.setId === setObj.id) {
      Storage.state.activeSession = null;
    }
    await Storage.save();
    renderSetup(setObj);
    showToast('回答履歴と出題サイクルをリセットしました。');
  }

  function openMergeModal() {
    if (Storage.state.sets.length < 2) {
      showToast('統合するには、2つ以上の問題セットが必要です。');
      return;
    }
    const s1 = $('mergeSrc1');
    const s2 = $('mergeSrc2');
    s1.innerHTML = '';
    s2.innerHTML = '';
    Storage.state.sets.forEach(s => {
      const o1 = document.createElement('option');
      o1.value = s.id;
      o1.textContent = `${s.name}（${s.questions.length}問）`;
      const o2 = o1.cloneNode(true);
      s1.appendChild(o1);
      s2.appendChild(o2);
    });
    s2.selectedIndex = 1;
    $('mergeNewName').value = '';
    openModal('mergeModal', s1);
  }

  async function executeMerge() {
    const id1 = $('mergeSrc1').value;
    const id2 = $('mergeSrc2').value;
    const newName = $('mergeNewName').value.trim();
    if (!newName) { showToast('新しいセット名を入力してください。'); return; }
    if (id1 === id2) { showToast('異なる2つのセットを選択してください。'); return; }
    if (Storage.state.sets.some(s => s.name === newName)) {
      showToast('同じ名前のセットが既に存在します。');
      return;
    }

    const set1 = Storage.state.sets.find(s => s.id === id1);
    const set2 = Storage.state.sets.find(s => s.id === id2);
    if (!set1 || !set2) return;

    const mergedQs = Core.mergeQuestionSets(set1.questions, set2.questions);
    const mergedCsv = Core.questionsToCsv(mergedQs);

    Storage.state.sets.unshift({
      id: genId(),
      name: newName,
      rawCsv: mergedCsv,
      questions: mergedQs,
      createdAt: new Date().toISOString()
    });
    await Storage.save();
    closeModal('mergeModal');
    renderHome();
    if (currentView !== 'home') goHome();
    showToast(`「${newName}」を作成しました（全${mergedQs.length}問）。`);
  }

  function downloadTextFile(filename, text, mime) {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000); // すぐに消すと、保存に失敗するブラウザがあります
  }

  /**
   * CSV を保存します。Excel で文字化けしないように、先頭に BOM を付けます。
   * @param {string} filename ファイル名
   * @param {string} csv CSV の文字列
   */
  function downloadCsv(filename, csv) {
    downloadTextFile(filename, '\uFEFF' + csv, 'text/csv;charset=utf-8');
  }

  function exportBackupJson() {
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      state: Storage.state
    };
    const stamp = new Date().toISOString().slice(0, 10);
    downloadTextFile(`csv-quiz-backup-${stamp}.json`, JSON.stringify(payload, null, 2), 'application/json');
    showToast('バックアップJSONを保存しました。');
  }

  /**
   * バックアップの JSON を読み、確認してから今のデータと入れ替えます。
   * 形式が合わないときと、取り消したときは、今のデータを変えません。
   * @param {File} file 選んだファイル
   */
  async function importBackupJson(file) {
    if (!file) return;
    let next = null;
    try {
      next = Core.normalizeBackup(JSON.parse(await file.text()));
    } catch (e) {
      /* JSON として読めないときは、下で同じ案内を出します */
    }
    if (!next) {
      showToast('バックアップとして読み込めないファイルです。今のデータは変えていません。');
      return;
    }

    closeModal('backupModal');
    const res = await openDialog({
      title: 'バックアップから復元する',
      message: `今のデータ（${Storage.state.sets.length} セット）を消して、バックアップ（${next.sets.length} セット・回答履歴 ${next.history.length} 件）に置き換えます。`,
      confirmText: '置き換える',
      danger: true
    });
    if (!res || !res.confirmed) {
      openBackupModal();
      return;
    }

    currentSession = null;
    lastFinishedSession = null;
    Storage._hydrate(next);
    await Storage.save();
    goHome();
    showToast(`バックアップを復元しました（${Storage.state.sets.length} セット）。`);
  }

  /** バックアップの画面を開きます。 */
  function openBackupModal() {
    openModal('backupModal', $('exportJsonBtn'));
  }

  async function clearAllData() {
    closeModal('backupModal');
    const res = await openDialog({
      title: '全データを初期化する',
      message: '登録したすべての問題セットと学習履歴を完全に削除します。よろしいですか。',
      confirmText: '初期化する',
      danger: true
    });
    if (!res || !res.confirmed) {
      openBackupModal();
      return;
    }

    currentSession = null;
    lastFinishedSession = null;
    Storage.state = { sets: [], history: [], askedCycle: {}, activeSession: null, nextHistoryId: 1, xp: 0 };
    await Storage.save();
    goHome();
    showToast('全データを初期化しました。');
  }

  /* ========================================================================
     5. イベント登録と初期化
     ======================================================================== */
  /** 設定に合わせて、派手な動きを付けるか決めます。 */
  function applyLiveliness() {
    document.body.classList.toggle('is-lively', Prefs.lively);
  }

  /** 音と演出の設定を開きます。 */
  function openPrefs() {
    $('bgmRange').value = Prefs.values.bgm;
    $('seRange').value = Prefs.values.se;
    $('effectsSelect').value = Prefs.values.effects;
    openModal('prefsModal', $('bgmRange'));
  }

  /** 音を出してよいかをまだ選んでいない人に、最初の画面を出します。 */
  function openTitle() {
    if (Prefs.chosen) return;
    $('titleMoya').innerHTML = moyaRow(3);
    openModal('titleModal', $('startWithSoundBtn'));
  }

  /**
   * 最初の画面を閉じて、選んだ設定を残します。
   * @param {boolean} sound 音を出すなら true
   */
  function closeTitle(sound) {
    Prefs.set({ sound });
    Sound.unlock();
    Sound.updateToggles();
    Sound.play('start');
    closeModal('titleModal');
  }

  function bindEvents() {
    const dz = $('dropzone');
    const fileInput = $('csvFileInput');
    dz.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('click', e => e.stopPropagation());
    dz.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        fileInput.click();
      }
    });
    dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('dragover'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
    dz.addEventListener('drop', e => {
      e.preventDefault();
      dz.classList.remove('dragover');
      if (e.dataTransfer.files[0]) handleFileUpload(e.dataTransfer.files[0]);
    });
    fileInput.addEventListener('change', e => {
      if (e.target.files[0]) handleFileUpload(e.target.files[0]);
      e.target.value = '';
    });

    $('downloadSampleBtn').addEventListener('click', () => {
      downloadCsv('sample_quiz.csv', Samples.IT_BASIC);
      showToast('サンプルCSVを保存しました。');
    });
    $('loadSampleBtn').addEventListener('click', () => {
      addCsvSet(SAMPLE_NAME, Samples.IT_BASIC, false);
    });

    $('resumeStartBtn').addEventListener('click', resumeSavedSession);
    $('resumeDiscardBtn').addEventListener('click', async () => {
      Storage.state.activeSession = null;
      await Storage.save();
      renderHome();
      showToast('前回の続きを破棄しました。');
    });

    $('setupBackBtn').addEventListener('click', goHome);
    $('setupResetBtn').addEventListener('click', handleResetSetHistory);
    document.querySelectorAll('#countOptions [data-count]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        selectedCount = Number(btn.dataset.count);
        document.querySelectorAll('#countOptions [data-count]').forEach(b => {
          b.setAttribute('aria-pressed', String(b === btn));
        });
      });
    });
    $('startQuizBtn').addEventListener('click', startNewQuiz);

    $('nextQuestionBtn').addEventListener('click', goNextQuestion);
    $('abandonQuizBtn').addEventListener('click', goHome);
    window.addEventListener('popstate', handlePopState);

    // キーボード操作（1〜9および0で10番目、Enterで次へ、Escでモーダル閉じる）
    document.addEventListener('keydown', e => {
      if (e.key === 'Tab' && isAnyModalOpen()) {
        trapFocus(e);
        return;
      }
      if (e.key === 'Escape') {
        if ($('dialogModal').classList.contains('open')) {
          closeDialog({ confirmed: false });
        } else if ($('mergeModal').classList.contains('open')) {
          closeModal('mergeModal');
        } else if ($('backupModal').classList.contains('open')) {
          closeModal('backupModal');
        } else if ($('prefsModal').classList.contains('open')) {
          closeModal('prefsModal');
        } else if ($('titleModal').classList.contains('open')) {
          closeTitle(false);
        }
        return;
      }

      if (currentView !== 'quiz' || isAnyModalOpen() || e.repeat || e.isComposing) return;
      const tag = (document.activeElement && document.activeElement.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (!answeredCurrent && ((e.key >= '1' && e.key <= '9') || e.key === '0')) {
        const n = e.key === '0' ? 10 : Number(e.key);
        const q = currentSession && currentSession.questions[currentSession.currentIdx];
        if (q && n <= q.choices.length) {
          e.preventDefault();
          handleAnswer(n);
        }
      } else if (answeredCurrent && e.key === 'Enter' && (tag !== 'BUTTON' || document.activeElement.id === 'nextQuestionBtn') && tag !== 'A') {
        e.preventDefault();
        goNextQuestion();
      }
    });

    $('retryWrongBtn').addEventListener('click', startRetryWrong);
    $('playAgainBtn').addEventListener('click', () => {
      if (lastFinishedSession) openSetup(lastFinishedSession.setId, true);
    });
    $('resultHomeBtn').addEventListener('click', goHome);
    $('filterWrongOnly').addEventListener('change', renderReviewList);

    // モーダル制御
    $('dialogCancelBtn').addEventListener('click', () => closeDialog({ confirmed: false }));
    $('dialogConfirmBtn').addEventListener('click', () => {
      closeDialog({ confirmed: true, value: $('dialogInput').value });
    });
    $('dialogInput').addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        closeDialog({ confirmed: true, value: $('dialogInput').value });
      }
    });
    $('dialogModal').addEventListener('click', e => {
      if (e.target === $('dialogModal')) closeDialog({ confirmed: false });
    });

    $('openMergeBtn').addEventListener('click', openMergeModal);
    $('mergeCancelBtn').addEventListener('click', () => closeModal('mergeModal'));
    $('mergeConfirmBtn').addEventListener('click', executeMerge);
    $('mergeModal').addEventListener('click', e => {
      if (e.target === $('mergeModal')) closeModal('mergeModal');
    });

    $('openBackupBtn').addEventListener('click', openBackupModal);
    $('backupCloseBtn').addEventListener('click', () => closeModal('backupModal'));
    $('backupModal').addEventListener('click', e => {
      if (e.target === $('backupModal')) closeModal('backupModal');
    });
    $('openPrefsBtn').addEventListener('click', openPrefs);
    $('prefsCloseBtn').addEventListener('click', () => closeModal('prefsModal'));
    $('prefsModal').addEventListener('click', e => {
      if (e.target === $('prefsModal')) closeModal('prefsModal');
    });
    $('bgmRange').addEventListener('input', e => {
      Prefs.set({ bgm: Number(e.target.value) });
      Sound.applyVolume();
    });
    $('seRange').addEventListener('change', e => {
      Prefs.set({ se: Number(e.target.value) });
      Sound.applyVolume();
      Sound.play('correct');
    });
    $('effectsSelect').addEventListener('change', e => {
      Prefs.set({ effects: e.target.value });
      applyLiveliness();
    });
    $('startWithSoundBtn').addEventListener('click', () => closeTitle(true));
    $('startSilentBtn').addEventListener('click', () => closeTitle(false));
    $('exportJsonBtn').addEventListener('click', exportBackupJson);
    $('importJsonBtn').addEventListener('click', () => $('importJsonInput').click());
    $('importJsonInput').addEventListener('change', e => {
      if (e.target.files[0]) importBackupJson(e.target.files[0]);
      e.target.value = '';
    });
    $('clearAllDataBtn').addEventListener('click', clearAllData);
  }

  async function initApp() {
    if (!$('viewHome')) return;
    await Storage.init();
    const badge = $('storageBadge');
    if (badge) {
      badge.textContent = Storage.mode === 'メモリ一時保存' ? '保存できません（閉じると消えます）' : 'この端末に保存します';
    }

    if (Storage.state.sets.length === 0 && Storage.state.history.length === 0) {
      const { questions } = Core.parseQuizCsv(Samples.IT_BASIC);
      Storage.state.sets.push({
        id: genId(),
        name: SAMPLE_NAME,
        rawCsv: Samples.IT_BASIC,
        questions,
        createdAt: new Date().toISOString()
      });
      await Storage.save();
    }

    bindEvents();
    // 再読込の後も、一覧から始めます(出題中だったときは、続きの案内を出します)
    history.replaceState({ view: 'home', depth: (history.state && history.state.depth) || 0 }, '');
    renderHome();
    switchView('home');
    applyLiveliness();
    openTitle();
  }

  window.CsvQuizApp = { initApp, showToast };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
  } else {
    initApp();
  }
})();
