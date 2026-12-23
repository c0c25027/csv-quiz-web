/* CSV Quiz コアロジック（ブラウザ・Node.js テスト共用） */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.QuizCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * RFC 4180 準拠の CSV パーサー（BOM除去、ダブルクォート・改行・カンマ対応）
   */
  function parseCsvRows(text) {
    const clean = String(text || '').replace(/^\uFEFF/, '');
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      if (inQuotes) {
        if (ch === '"') {
          if (clean[i + 1] === '"') {
            field += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          field += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === ',') {
          row.push(field);
          field = '';
        } else if (ch === '\r' || ch === '\n') {
          if (ch === '\r' && clean[i + 1] === '\n') i++;
          row.push(field);
          if (row.some(cell => cell.trim() !== '')) rows.push(row);
          row = [];
          field = '';
        } else {
          field += ch;
        }
      }
    }
    row.push(field);
    if (row.some(cell => cell.trim() !== '')) rows.push(row);
    return rows;
  }

  /**
   * CSV の文字列を、問題の配列に変えます。
   * 列の形式: index,group,quiz,answer,instruction,1,2,3,...
   * - index が重複している場合は、一意な番号に振り直します。
   * - 選択肢の空欄は飛ばします。途中に空欄があるときは、answer も詰めた後の番号に直します。
   * - 選択肢が2つ未満の行と、answer が空欄を指す行は、読み込みません。
   * @param {string} content CSV の文字列
   * @returns {{questions: object[], skipped: number, reindexed: number}} 問題、飛ばした行の数、振り直した数
   */
  function parseQuizCsv(content) {
    const rawRows = parseCsvRows(content);
    const questions = [];
    let skipped = 0;
    let reindexed = 0;
    const usedIndices = new Set();
    let maxIdx = 0;

    for (let i = 0; i < rawRows.length; i++) {
      const r = rawRows[i];
      if (i === 0 && r[0].trim().toLowerCase() === 'index') continue;
      if (r.length < 6) {
        skipped++;
        continue;
      }

      let idx = Number.parseInt(r[0].trim(), 10);
      const group = Number.parseInt(r[1].trim(), 10);
      const quiz = r[2].trim();
      const rawAnswer = Number.parseInt(r[3].trim(), 10);
      const instruction = (r[4] || '').trim();
      const cells = r.slice(5).map(c => c.trim());
      const choices = cells.filter(c => c !== '');
      // answer は CSV の列の番号なので、空欄を詰めた後の番号に直します(空欄や範囲外を指すときは 0)
      const answer = cells[rawAnswer - 1] ? cells.slice(0, rawAnswer).filter(c => c !== '').length : 0;

      if (
        Number.isNaN(idx) ||
        Number.isNaN(group) ||
        group < 0 ||
        !quiz ||
        choices.length < 2 ||
        answer < 1
      ) {
        skipped++;
        continue;
      }

      if (usedIndices.has(idx)) {
        idx = maxIdx + 1;
        reindexed++;
      }
      usedIndices.add(idx);
      if (idx > maxIdx) maxIdx = idx;

      questions.push({ index: idx, group, quiz, answer, instruction, choices });
    }
    return { questions, skipped, reindexed };
  }

  function escapeCsvCell(val) {
    const s = String(val ?? '');
    if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function questionsToCsv(questions) {
    const maxChoices = questions.reduce((m, q) => Math.max(m, q.choices.length), 0);
    const header = ['index', 'group', 'quiz', 'answer', 'instruction'];
    for (let i = 1; i <= maxChoices; i++) header.push(String(i));
    const lines = [header.join(',')];
    for (const q of questions) {
      const padded = q.choices.slice();
      while (padded.length < maxChoices) padded.push('');
      const cells = [q.index, q.group, q.quiz, q.answer, q.instruction, ...padded].map(escapeCsvCell);
      lines.push(cells.join(','));
    }
    return lines.join('\r\n');
  }

  function shuffle(arr, rng) {
    const randomFn = typeof rng === 'function' ? rng : Math.random;
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(randomFn() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /**
   * group=0 は単独問題、group>0 は同一グループを塊にして塊内は index 昇順
   */
  function buildUnits(questions) {
    const groupMap = new Map();
    const units = [];
    for (const q of questions) {
      if (q.group === 0) {
        units.push([q]);
      } else {
        if (!groupMap.has(q.group)) groupMap.set(q.group, []);
        groupMap.get(q.group).push(q);
      }
    }
    for (const list of groupMap.values()) {
      list.sort((a, b) => a.index - b.index);
      units.push(list);
    }
    return units;
  }

  /**
   * 出題サイクル管理付きの問題選出
   */
  function selectQuestionsCycled(questions, count, askedSet, rng) {
    if (!questions.length) return { selected: [], resetHappened: false };
    const units = buildUnits(questions);
    let remaining = units.filter(u => u.some(q => !askedSet.has(q.index)));
    let resetHappened = false;
    if (remaining.length === 0) {
      remaining = units;
      resetHappened = true;
    }
    const shuffled = shuffle(remaining, rng);
    const selected = [];
    for (const unit of shuffled) {
      if (count !== -1 && selected.length >= count) break;
      selected.push(...unit);
    }
    return { selected, resetHappened };
  }

  /**
   * 2つの問題配列を合成（index と非0 group を衝突しないよう再採番）
   */
  function mergeQuestionSets(questions1, questions2) {
    const maxIdx = questions1.reduce((m, q) => Math.max(m, q.index), 0);
    const maxGrp = questions1.reduce((m, q) => Math.max(m, q.group), 0);
    const q1 = questions1.map(q => ({ ...q, choices: q.choices.slice() }));
    const q2 = questions2.map(q => ({
      ...q,
      index: q.index + maxIdx,
      group: q.group > 0 ? q.group + maxGrp : 0,
      choices: q.choices.slice()
    }));
    return [...q1, ...q2];
  }

  /**
   * 各問題の最新回答マップを算出（単調増加 id 優先）
   */
  function getLatestAnswersMap(history, setId) {
    const sorted = history
      .filter(h => h.setId === setId)
      .slice()
      .sort((a, b) => (a.id || 0) - (b.id || 0));
    const map = new Map();
    for (const h of sorted) {
      map.set(h.quizIndex, Boolean(h.isCorrect));
    }
    return map;
  }

  /**
   * 問題セットの成績を数えます。
   * 同じ名前で上書きして問題が減ったときのために、今のセットにある問題だけを数えます。
   * @param {object} setObj 問題セット
   * @param {object[]} history すべての回答履歴
   * @param {Object<string, number[]>} askedCycle セットごとの、出題済みの index
   * @returns {{total: number, answered: number, correct: number, wrong: number, rate: number, askedCount: number}}
   */
  function computeSetStats(setObj, history, askedCycle) {
    const total = setObj.questions.length;
    const indices = new Set(setObj.questions.map(q => q.index));
    const latest = getLatestAnswersMap(history, setObj.id);
    let correct = 0;
    let wrong = 0;
    for (const [index, ok] of latest) {
      if (!indices.has(index)) continue;
      if (ok) correct++;
      else wrong++;
    }
    const answered = correct + wrong;
    const rate = total > 0 ? Math.round((correct / total) * 100) : 0;
    const askedCount = (askedCycle[setObj.id] || []).filter(i => indices.has(i)).length;
    return { total, answered, correct, wrong, rate, askedCount };
  }

  /**
   * 1つの問題が、出題できる形になっているかを調べます。
   * @param {any} q 調べる値
   * @returns {boolean} 出題できるなら true
   */
  function isValidQuestion(q) {
    return Boolean(
      q && typeof q === 'object' &&
      Number.isInteger(q.index) &&
      Number.isInteger(q.group) && q.group >= 0 &&
      typeof q.quiz === 'string' && q.quiz !== '' &&
      (q.instruction === undefined || typeof q.instruction === 'string') &&
      Array.isArray(q.choices) && q.choices.length >= 2 && q.choices.every(c => typeof c === 'string') &&
      Number.isInteger(q.answer) && q.answer >= 1 && q.answer <= q.choices.length
    );
  }

  /**
   * 中断中の記録が、再開できる形になっているかを調べます。
   * @param {any} s 調べる値
   * @returns {boolean} 再開できるなら true
   */
  function isValidSession(s) {
    return Boolean(
      s && typeof s === 'object' &&
      typeof s.setId === 'string' && typeof s.setName === 'string' &&
      Array.isArray(s.questions) && s.questions.length > 0 && s.questions.every(isValidQuestion) &&
      Number.isInteger(s.currentIdx) && s.currentIdx >= 0 && s.currentIdx < s.questions.length &&
      Number.isInteger(s.correctCount) &&
      Array.isArray(s.wrongIndices) && s.wrongIndices.every(i => Number.isInteger(i) && i >= 0 && i < s.questions.length) &&
      Array.isArray(s.answersLog) && s.answersLog.every(a => a && Array.isArray(a.choices))
    );
  }

  /**
   * バックアップの中身を調べ、復元してよい状態に整えます。
   * 問題セットに1つでも壊れた問題があれば、全体を受け入れません(一部だけの復元で、気付かずに失うのを防ぐため)。
   * 履歴と中断中の記録は、壊れたものだけを除きます。
   * @param {any} parsed JSON.parse した値
   * @returns {object|null} 復元する状態。受け入れられないときは null
   */
  function normalizeBackup(parsed) {
    const st = parsed && typeof parsed === 'object' ? parsed.state || parsed : null;
    if (!st || !Array.isArray(st.sets) || !Array.isArray(st.history)) return null;
    const setsOk = st.sets.every(s =>
      s && typeof s.id === 'string' && s.id !== '' && typeof s.name === 'string' && s.name !== '' &&
      Array.isArray(s.questions) && s.questions.length > 0 && s.questions.every(isValidQuestion)
    );
    if (!setsOk) return null;

    const ids = new Set(st.sets.map(s => s.id));
    const cycle = st.askedCycle && typeof st.askedCycle === 'object' ? st.askedCycle : {};
    return {
      sets: st.sets,
      history: st.history.filter(h =>
        h && ids.has(h.setId) && Number.isInteger(h.quizIndex) && typeof h.isCorrect === 'boolean'),
      askedCycle: Object.fromEntries(
        Object.entries(cycle).filter(([id, list]) => ids.has(id) && Array.isArray(list))),
      activeSession: isValidSession(st.activeSession) && ids.has(st.activeSession.setId) ? st.activeSession : null,
      nextHistoryId: Number(st.nextHistoryId) || 1,
      xp: Math.max(0, Math.floor(Number(st.xp) || 0))
    };
  }

  /**
   * バイト列から UTF-8（厳格）→ Shift_JIS の順で安全にテキスト化
   */
  function decodeCsvBuffer(arrayBuffer) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(arrayBuffer);
    } catch (e) {
      try {
        return new TextDecoder('shift_jis').decode(arrayBuffer);
      } catch (e2) {
        return new TextDecoder('utf-8').decode(arrayBuffer);
      }
    }
  }

  return {
    parseCsvRows,
    parseQuizCsv,
    escapeCsvCell,
    questionsToCsv,
    shuffle,
    buildUnits,
    selectQuestionsCycled,
    mergeQuestionSets,
    getLatestAnswersMap,
    computeSetStats,
    normalizeBackup,
    decodeCsvBuffer
  };
});
