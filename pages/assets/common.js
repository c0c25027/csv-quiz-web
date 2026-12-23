/* 紹介ページで使う、コピーの処理です。 */
(function () {
  'use strict';

  /**
   * 文字列をクリップボードにコピーします。使えないブラウザでは、古い方法で試します。
   * @param {string} text コピーする文字列
   * @returns {Promise<boolean>} コピーできたら true
   */
  async function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (e) {
        /* フォールバックへ */
      }
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e) {
      return false;
    }
  }

  /** 「プロンプトをコピーする」ボタンに、コピーの処理を付けます。 */
  function initPromptCopy() {
    const copyBtn = document.getElementById('copyPromptBtn');
    const promptEl = document.getElementById('csvPromptText');
    const statusEl = document.getElementById('promptStatus');
    if (!copyBtn || !promptEl || !statusEl) return;
    copyBtn.addEventListener('click', async () => {
      const ok = await copyText(promptEl.textContent);
      statusEl.textContent = ok
        ? '✓ コピーしました。AI の入力欄に貼り付けてください。'
        : 'コピーできませんでした。枠の中の文章を選んで、コピーしてください。';
    });
  }

  initPromptCopy();
})();
