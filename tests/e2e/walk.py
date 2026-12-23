"""アプリを本物のブラウザで動かし、全機能を最初から最後まで通して確かめます。

使い方:
    pip install -r tests/e2e/requirements.txt && playwright install chromium
    python tests/e2e/walk.py [--url 公開中のサイトの app.html] [chromium firefox webkit]

動作:
    - --url を省くと、pages/ を手元のサーバーで配信して調べます。
    - 1項目ごとに、新しい保存領域で動かします。JavaScript のエラーと、外部への通信も失敗とします。
戻り値: 0 = すべて OK / 1 = NG がある
"""
import argparse
import functools
import http.server
import json
import tempfile
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

PAGES = Path(__file__).resolve().parents[2] / "pages"
URL = ""
TMP = Path(tempfile.mkdtemp())

HEAD = "index,group,quiz,answer,instruction,1,2,3,4\n"
FILES = {
    "utf8.csv": (HEAD + "1,0,日本の首都は？,1,解説です,東京,大阪,京都,奈良\n2,0,1+1は？,2,,1,2,3,4\n").encode(),
    "sjis.csv": (HEAD + "1,0,日本の首都は？,1,解説です,東京,大阪,京都,奈良\n").encode("cp932"),
    "bad.csv": "これはCSVではありません\nただの文章です\n".encode(),
    "partbad.csv": (HEAD + "1,0,正しい行,1,,あ,い,う,え\nx,0,番号なし,1,,あ,い,う,え\n3,0,答えが範囲外,9,,あ,い,う,え\n").encode(),
    "blank.csv": (HEAD + "1,0,3番のCが正解,3,,A,,C,D\n").encode(),
    "one.csv": (HEAD + "1,0,選択肢が1つ,1,,A,,,\n").encode(),
    "badjson.json": b'{"sets": 1}',
    "evil.json": json.dumps({"state": {"sets": [{"id": "a", "name": "壊れたセット", "questions": [{"index": 1}]}], "history": []}}).encode(),
}
for name, data in FILES.items():
    (TMP / name).write_bytes(data)


def upload(page, name, title=None):
    """CSV を選び、確認画面で登録します。"""
    page.set_input_files("#csvFileInput", str(TMP / name))
    page.wait_for_timeout(300)
    if page.locator("#dialogModal.open").count():
        if title:
            page.fill("#dialogInput", title)
        page.click("#dialogConfirmBtn")
        page.wait_for_timeout(300)


def begin(page, nth=0, count="-1"):
    """nth 番目の問題セットを開き、出題を始めます。"""
    page.get_by_role("button", name="問題を解く").nth(nth).click()
    page.click(f'#countOptions [data-count="{count}"]')
    page.click("#startQuizBtn")
    page.wait_for_selector("#viewQuiz:not(.hidden)")


def current(page):
    """ブラウザに保存されている状態を返します。"""
    return page.evaluate("""async () => { const db = await new Promise((a, b) => { const r = indexedDB.open('CsvQuizAppDB');
      r.onsuccess = () => a(r.result); r.onerror = b; });
      return await new Promise(a => { const q = db.transaction('kv').objectStore('kv').get('state'); q.onsuccess = () => a(q.result); }); }""")


def answer_all(page, wrong=0, stop=None):
    """Enter で進みながら解きます。最初の wrong 問は、わざと間違えます。"""
    n = 0
    while page.locator("#viewQuiz:not(.hidden)").count():
        if stop is not None and n == stop:
            return n
        sess = current(page)["activeSession"]
        q = sess["questions"][sess["currentIdx"]]
        a = q["answer"]
        pick = (1 if a != 1 else 2) if n < wrong else a
        page.keyboard.press(str(pick % 10))
        page.wait_for_timeout(60)
        page.keyboard.press("Enter")
        page.wait_for_timeout(60)
        n += 1
    return n


def t_next_button(p):
    begin(p)
    p.locator("#choicesList .choice-btn").first.click()
    p.wait_for_timeout(200)
    return p.locator("#nextQuestionBtn").is_visible(), "回答後の「次の問題へ進む」が見えるか"


def t_utf8(p):
    upload(p, "utf8.csv")
    return p.get_by_text("全 2 問").count() == 1, p.locator("#toast").inner_text()


def t_sjis(p):
    upload(p, "sjis.csv")
    return "日本の首都は？" == current(p)["sets"][0]["questions"][0]["quiz"], current(p)["sets"][0]["questions"][0]["quiz"]


def t_bad(p):
    upload(p, "bad.csv")
    return "読み込める問題がありません" in p.locator("#toast").inner_text(), p.locator("#toast").inner_text()


def t_partbad(p):
    p.set_input_files("#csvFileInput", str(TMP / "partbad.csv"))
    p.wait_for_timeout(300)
    msg = p.locator("#dialogMessage").inner_text()
    return "2 行は読み飛ばし" in msg, msg


def t_blank(p):
    upload(p, "blank.csv")
    q = current(p)["sets"][0]["questions"][0]
    got = q["choices"][q["answer"] - 1]
    return got == "C", f"正解は C のはずが「{got}」"


def t_one(p):
    upload(p, "one.csv")
    return len(current(p)["sets"]) == 1 and "読み込める問題がありません" in p.locator("#toast").inner_text(), "選択肢1つの問題を拒むか: " + p.locator("#toast").inner_text()


def t_full(p):
    begin(p)
    n = answer_all(p, wrong=3)
    return p.locator("#resultScoreText").inner_text() == "7 / 10", f"{n}問、{p.locator('#resultScoreText').inner_text()}"


def t_retry(p):
    begin(p)
    answer_all(p, wrong=2)
    p.click("#retryWrongBtn")
    p.wait_for_selector("#viewQuiz:not(.hidden)")
    n = answer_all(p)
    p.click("#resultHomeBtn")
    return n == 2 and p.get_by_text("✓ 全問正解").count() == 1, f"復習 {n} 問"


def t_recent_wrong(p):
    begin(p)
    answer_all(p, wrong=2)
    p.click("#resultHomeBtn")
    begin(p, count="-2")
    return p.locator("#quizProgressText").inner_text().startswith("第 1 問 / 全 2 問"), p.locator("#quizProgressText").inner_text()


def t_resume_reload(p):
    begin(p)
    answer_all(p, wrong=1, stop=4)
    p.reload()
    p.wait_for_timeout(400)
    desc = p.locator("#resumeDesc").inner_text()
    p.click("#resumeStartBtn")
    p.wait_for_timeout(100)
    txt = p.locator("#quizProgressText").inner_text()
    answer_all(p)
    return txt.startswith("第 5 問") and p.locator("#resultScoreText").inner_text() == "9 / 10", f"{desc} → {txt} → {p.locator('#resultScoreText').inner_text()}"


def t_abandon(p):
    begin(p)
    answer_all(p, stop=2)
    p.click("#abandonQuizBtn")
    p.wait_for_timeout(200)
    return "第 3 問" in p.locator("#resumeDesc").inner_text(), p.locator("#resumeDesc").inner_text()


def t_back(p):
    """出題 → 戻る → 出題設定 → 戻る → 一覧。進み具合が残り、「進む」で続きに戻れるか。"""
    begin(p)
    answer_all(p, stop=2)
    p.go_back()
    p.wait_for_timeout(300)
    setup = p.locator("#viewSetup:not(.hidden)").count() == 1
    p.go_back()
    p.wait_for_timeout(300)
    desc = p.locator("#resumeDesc").inner_text()
    p.go_forward()
    p.wait_for_timeout(200)
    p.go_forward()
    p.wait_for_timeout(300)
    again = p.locator("#quizProgressText").inner_text()
    return setup and "第 3 問" in desc and again.startswith("第 3 問"), f"設定={setup}、一覧「{desc}」、進む「{again}」"


def t_back_result(p):
    """結果の画面から「戻る」で、終わった問題に戻らず設定に戻るか。「ホームへ戻る」の後の「戻る」でサイトを離れるか。"""
    p.goto(URL.replace("app.html", "index.html"))
    p.goto(URL)
    p.wait_for_timeout(300)
    begin(p)
    answer_all(p)
    p.go_back()
    p.wait_for_timeout(300)
    setup = p.locator("#viewSetup:not(.hidden)").count() == 1
    p.click("#setupBackBtn")
    p.wait_for_timeout(300)
    home = p.locator("#viewHome:not(.hidden)").count() == 1
    p.go_back()
    p.wait_for_timeout(500)
    return setup and home and "index.html" in p.url, f"設定={setup}、一覧={home}、その次={p.url.rsplit('/', 1)[1]}"


def t_ten(p):
    """10択を、数字キーの 0 で答えられるか。"""
    head = "index,group,quiz,answer,instruction," + ",".join(map(str, range(1, 11)))
    (TMP / "ten.csv").write_text(head + "\n1,0,10番が正解,10,," + ",".join("abcdefghij") + "\n")
    upload(p, "ten.csv")
    begin(p)
    p.keyboard.press("0")
    p.wait_for_timeout(200)
    return p.locator("#feedbackHeading").inner_text() == "✓ 正解です", p.locator("#feedbackCorrectAnswer").inner_text()


def t_drop(p):
    """CSV のドラッグ＆ドロップ。"""
    p.evaluate("""text => { const d = new DataTransfer(); d.items.add(new File([text], 'drop.csv'));
      document.querySelector('#dropzone').dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true })); }""",
               FILES["utf8.csv"].decode())
    p.wait_for_selector("#dialogModal.open")
    return p.locator("#dialogInput").input_value() == "drop", p.locator("#dialogMessage").inner_text()


def t_touch(p):
    """画面のボタンだけで、開始から結果まで進めるか(キーボードなし)。"""
    begin(p)
    for _ in range(10):
        p.locator("#choicesList .choice-btn").first.click()
        p.locator("#nextQuestionBtn").click()
        p.wait_for_timeout(40)
    return p.locator("#viewResult:not(.hidden)").count() == 1, p.locator("#resultScoreText").inner_text()


def t_overwrite(p):
    """問題の少ない CSV で上書きしても、成績の数が問題の数を超えないか。"""
    begin(p)
    answer_all(p)
    p.click("#resultHomeBtn")
    p.wait_for_timeout(200)
    upload(p, "utf8.csv", "サンプル: IT の基礎（10問）")
    p.click("#dialogConfirmBtn")
    p.wait_for_timeout(300)
    meta = p.locator(".set-item__meta").first.inner_text().replace("\n", " ")
    return "全 2 問" in meta and "回答済 2 問" in meta and "100%" in meta, meta


def t_clear_in_quiz(p):
    """出題中に初期化しても、消したはずの続きが残らないか。"""
    begin(p)
    answer_all(p, stop=2)
    p.set_viewport_size({"width": 1280, "height": 900})  # スマホの幅では、出題中にこのボタンを隠します
    p.evaluate("scrollTo(0, 0)")
    p.click("#openBackupBtn")
    p.click("#clearAllDataBtn")
    p.click("#dialogConfirmBtn")
    p.wait_for_timeout(400)
    st = current(p)
    return st["activeSession"] is None and st["sets"] == [] and p.locator("#viewHome:not(.hidden)").count() == 1, "続き " + str(st["activeSession"])


def t_manage(p):
    """名前の変更、サンプルの追加、成績のリセット、削除。"""
    p.get_by_role("button", name="名前を変える").click()
    p.fill("#dialogInput", "変更後")
    p.keyboard.press("Enter")
    p.wait_for_timeout(200)
    p.click("#loadSampleBtn")
    p.wait_for_timeout(200)
    names = [x["name"] for x in current(p)["sets"]]
    begin(p)
    answer_all(p, stop=1)
    p.click("#abandonQuizBtn")
    p.wait_for_timeout(200)
    p.get_by_role("button", name="問題を解く").first.click()
    p.click("#setupResetBtn")
    p.click("#dialogConfirmBtn")
    p.wait_for_timeout(200)
    cleared = current(p)["history"] == []
    p.click("#setupBackBtn")
    p.wait_for_timeout(200)
    p.get_by_role("button", name="削除する").first.click()
    p.click("#dialogConfirmBtn")
    p.wait_for_timeout(200)
    left = [x["name"] for x in current(p)["sets"]]
    return "変更後" in names and len(names) == 2 and cleared and left == ["変更後"], f"{names} → {left}"


def t_title_sound(p):
    """最初の画面で「音あり」を選ぶと、曲が鳴り、出題と結果で切り替わるか。再読込では出ないか。"""
    shown = p.locator("#titleModal.open").count() == 1
    p.click("#startWithSoundBtn")
    for _ in range(30):  # 音の装置の準備に時間がかかるブラウザがあります
        if p.evaluate("QuizSound.ctx.state") == "running":
            break
        p.wait_for_timeout(200)
    home = p.evaluate("[QuizSound.scene, QuizSound.ctx && QuizSound.ctx.state, !!QuizSound.timer]")
    begin(p)
    quiz = p.evaluate("[QuizSound.scene, !!QuizSound.timer]")
    answer_all(p)
    result = p.evaluate("[QuizSound.scene, !!QuizSound.timer]")
    p.click("#resultHomeBtn")
    p.wait_for_timeout(200)
    p.locator("[data-sound-toggle]").first.click()
    off = p.evaluate("[QuizPrefs.values.sound, !!QuizSound.timer]")
    p.reload()
    p.wait_for_selector(".set-item")
    again = p.locator("#titleModal.open").count()
    if p.context.browser.browser_type.name == "firefox" and home[1] == "suspended":
        home[1] = "running"  # 音の装置がない環境(CI など)の Firefox は、音を始められません。曲の切り替えだけを調べます
    return shown and home == ["home", "running", True] and quiz == ["quiz", True] and result == [None, False] and off == [False, False] and again == 0, f"{home} {quiz} {result} 消音={off}"


def t_title_silent(p):
    """「音なし」を選ぶと、音の準備をしないか。Esc でも同じか。"""
    p.keyboard.press("Escape")
    p.wait_for_timeout(200)
    begin(p)
    answer_all(p, stop=2)
    st = p.evaluate("[QuizPrefs.values.sound, QuizSound.ctx]")
    return st == [False, None] and p.locator("#titleModal.open").count() == 0, str(st)


def t_game(p):
    """コンボ・得点・モヤの数・レベル・ランクが、決まりのとおりか。"""
    begin(p)
    answer_all(p, stop=4)
    combo, score = p.locator("#hudCombo b").inner_text(), p.locator("#hudScore").inner_text()
    p.reload()
    p.wait_for_selector(".set-item")
    p.click("#resumeStartBtn")
    p.wait_for_selector("#viewQuiz:not(.hidden)")
    kept = p.locator("#hudScore").inner_text()
    answer_all(p, wrong=2)
    p.wait_for_timeout(3200)
    got = [p.locator(x).inner_text() for x in ("#resultRankText", "#resultGameScore", "#resultMaxCombo", "#resultLevel")]
    moya = p.locator("#resultMoya .moya").count()
    p.click("#resultHomeBtn")
    p.wait_for_timeout(200)
    home = p.locator("#playerMoya").inner_text()
    p.get_by_role("button", name="モヤを晴らす").click()
    p.wait_for_selector("#viewQuiz:not(.hidden)")
    n = answer_all(p)
    # 4問連続 100+120+140+160=520、2問間違い、4問連続 520 → 1040点、経験値 104
    ok = combo == "4" and score == kept == "520" and got == ["A", "1,040", "4", "1 → 2"] and moya == 2 and "2 体" in home and n == 2
    return ok and p.locator("#resultRankText").inner_text() == "S", f"{combo}コンボ {score}点→{kept} {got} モヤ{moya} {home}"


def t_calm(p):
    """演出を「出さない」にすると、何も描かないか。"""
    p.click("#openPrefsBtn")
    p.select_option("#effectsSelect", "calm")
    p.click("#prefsCloseBtn")
    begin(p)
    answer_all(p, stop=1)
    p.locator("#choicesList .choice-btn").first.click()
    n = p.locator(".fx-canvas").count()
    return n == 0 and p.locator("body.is-lively").count() == 0, f"演出の要素 {n}"


def t_focus(p):
    """出題中の演出が空の中だけに収まり、0.7秒後には終わり、動き続けるものがないか。"""
    begin(p)
    answer_key = """() => new Promise(a => { const r = indexedDB.open('CsvQuizAppDB'); r.onsuccess = () => {
      const q = r.result.transaction('kv').objectStore('kv').get('state'); q.onsuccess = () => a(q.result.activeSession.questions[0].answer); }; })"""
    p.keyboard.press(str(p.evaluate(answer_key)))
    p.wait_for_timeout(120)
    outside = p.evaluate("""() => { const c = document.querySelector('.fx-canvas'), s = document.querySelector('#stage').getBoundingClientRect(), k = c.width / innerWidth;
      const y = Math.ceil((s.bottom + 2) * k), d = c.getContext('2d').getImageData(0, y, c.width, c.height - y).data; return d.some(v => v !== 0); }""")
    p.wait_for_timeout(600)
    left = p.evaluate("[QuizFx.running, document.getAnimations().filter(a => a.playState === 'running' && a.effect.getTiming().iterations === Infinity).length]")
    return outside is False and left == [False, 0], f"空の外に描いた={outside}、残り {left}"


def t_cleanup(p):
    """全問正解のお祝いが、2秒台までに終わるか。"""
    begin(p)
    answer_all(p)
    p.wait_for_timeout(2600)
    left = p.evaluate("[QuizFx.running, QuizFx.items.length]")
    return left == [False, 0], str(left)


def t_demo(p):
    """紹介ページの体験: 間違えるとモヤが育ち、正解すると晴れるか。"""
    p.goto(URL.replace("app.html", "index.html"))
    p.get_by_role("button", name="144時間").click()
    grown = p.locator("#demo .is-grown").count() == 1
    p.get_by_role("button", name="168時間").click()
    p.wait_for_timeout(200)
    return grown and p.locator("#demo .is-gone").count() == 1, p.locator(".demo__message").inner_text()


def t_merge(p):
    upload(p, "utf8.csv")
    p.click("#openMergeBtn")
    p.fill("#mergeNewName", "統合")
    p.click("#mergeConfirmBtn")
    p.wait_for_timeout(300)
    s = current(p)["sets"][0]
    idx = [q["index"] for q in s["questions"]]
    begin(p)
    n = answer_all(p)
    return len(idx) == 12 == len(set(idx)) and n == 12, f"{len(idx)}問、解けた数 {n}"


def t_backup(p):
    begin(p)
    answer_all(p, wrong=2)
    p.click("#resultHomeBtn")
    before = current(p)
    p.click("#openBackupBtn")
    with p.expect_download(timeout=5000) as d:
        p.click("#exportJsonBtn")
    f = TMP / "b.json"
    d.value.save_as(f)
    p.click("#clearAllDataBtn")
    p.click("#dialogConfirmBtn")
    p.wait_for_timeout(300)
    empty = len(current(p)["sets"]) == 0
    p.click("#openBackupBtn")
    p.set_input_files("#importJsonInput", str(f))
    p.click("#dialogConfirmBtn")
    p.wait_for_timeout(400)
    after = current(p)
    return empty and before["sets"] == after["sets"] and before["history"] == after["history"], f"初期化で空={empty}、復元後の履歴 {len(after['history'])} 件"


def t_badjson(p):
    p.click("#openBackupBtn")
    p.set_input_files("#importJsonInput", str(TMP / "badjson.json"))
    p.wait_for_timeout(300)
    return "読み込めないファイル" in p.locator("#toast").inner_text() and len(current(p)["sets"]) == 1, p.locator("#toast").inner_text()


def t_eviljson(p):
    p.click("#openBackupBtn")
    p.set_input_files("#importJsonInput", str(TMP / "evil.json"))
    p.wait_for_timeout(300)
    toast = p.locator("#toast").inner_text()
    return "読み込めないファイル" in toast and current(p)["sets"][0]["name"] != "壊れたセット", "中身の欠けたバックアップ → " + toast


def t_restore_confirm(p):
    begin(p)
    answer_all(p, wrong=1)
    p.click("#resultHomeBtn")
    good = TMP / "g.json"
    good.write_text(json.dumps({"state": {"sets": [], "history": []}}))
    p.click("#openBackupBtn")
    p.set_input_files("#importJsonInput", str(good))
    p.wait_for_timeout(300)
    return p.locator("#dialogModal.open").count() == 1, f"復元の前に確認が出るか(今の残りセット {len(current(p)['sets'])})"


def t_clear_reload(p):
    p.click("#openBackupBtn")
    p.click("#clearAllDataBtn")
    p.click("#dialogCancelBtn")
    back = p.locator("#backupModal.open").count() == 1
    p.click("#clearAllDataBtn")
    p.click("#dialogConfirmBtn")
    p.wait_for_timeout(300)
    return back and p.locator(".empty-state").count() == 1, f"取り消しで元の画面に戻る={back}"


def t_keyboard(p):
    """Tab と Enter だけで、開始から結果まで進みます。"""
    def to(sel):
        for _ in range(60):
            if p.evaluate("s => document.activeElement && document.activeElement.matches(s)", sel):
                return True
            p.keyboard.press("Tab")
        return False
    ok1 = to(".set-item .btn--primary")
    p.keyboard.press("Enter")
    ok2 = to("#startQuizBtn")
    p.keyboard.press("Enter")
    p.wait_for_timeout(200)
    n = answer_all(p)
    return ok1 and ok2 and n == 10, f"{ok1},{ok2},{n}問"


def t_focus_enter(p):
    """Tab で選択肢に移り、Enter で答えて、もう一度 Enter で進めるか。"""
    begin(p)
    p.locator("#choicesList .choice-btn").first.focus()
    p.keyboard.press("Enter")
    p.wait_for_timeout(200)
    a = p.locator("#quizProgressText").inner_text()
    p.keyboard.press("Enter")
    p.wait_for_timeout(200)
    b = p.locator("#quizProgressText").inner_text()
    return a.startswith("第 1 問") and b.startswith("第 2 問"), f"{a} → {b}"


def t_modal_trap(p):
    p.click("#openBackupBtn")
    p.wait_for_timeout(200)
    inside0 = p.evaluate("document.querySelector('#backupModal').contains(document.activeElement)")
    outs = 0
    for _ in range(12):
        p.keyboard.press("Tab")
        if not p.evaluate("document.querySelector('#backupModal').contains(document.activeElement)"):
            outs += 1
    return inside0 and outs == 0, f"開いた直後に中へ移る={inside0}、12回の Tab で外に出た回数 {outs}"


def t_count_look(p):
    p.get_by_role("button", name="問題を解く").first.click()
    p.click('#countOptions [data-count="5"]')
    p.wait_for_timeout(300)
    bg = p.evaluate("""() => ['5','10','20'].map(n => getComputedStyle(document.querySelector(`#countOptions [data-count="${n}"]`)).backgroundColor)""")
    return bg[0] != bg[2] and bg[1] == bg[2], f"「5問」を選んだときの色 5/10/20 = {bg}"


def t_csv_bom(p):
    with p.expect_download(timeout=5000) as d:
        p.get_by_role("button", name="CSVを保存する").first.click()
    f = TMP / "x.csv"
    d.value.save_as(f)
    return f.read_bytes()[:3] == b"\xef\xbb\xbf", f"BOM の有無(ないと Excel で文字化けしやすい): {f.read_bytes()[:3]!r}"


# 音の設定をまだ選んでいない、初めての人として動かす項目
FIRST_VISIT = {"t_title_sound", "t_title_silent", "t_demo"}
TESTS = [v for k, v in list(globals().items()) if k.startswith("t_")]


def serve():
    """pages/ を空いているポートで配信し、app.html の URL を返します。"""
    class Quiet(http.server.SimpleHTTPRequestHandler):
        """アクセスの記録を出さない配信です。"""

        def log_message(self, *args):
            """何も出しません。"""

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(PAGES)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{server.server_port}/app.html"


def run(playwright, name):
    """1つのブラウザで全項目を動かし、NG の数を返します。"""
    browser = getattr(playwright, name).launch()
    print(f"== {name} {browser.version}")
    bad = 0
    base = URL.rsplit("/", 1)[0]
    for test in TESTS:
        context = browser.new_context(viewport={"width": 390, "height": 760}, accept_downloads=True)
        if test.__name__ not in FIRST_VISIT:
            context.add_init_script("if (!localStorage.csv_quiz_prefs_v1) localStorage.csv_quiz_prefs_v1 = JSON.stringify({ sound: false, effects: 'full' })")
        page = context.new_page()
        page.set_default_timeout(6000)
        errors, external = [], []
        page.on("pageerror", lambda e, box=errors: box.append(str(e)[:100]))
        page.on("request", lambda r, box=external: box.append(r.url) if not r.url.startswith((base, "blob:", "data:")) else None)
        try:
            page.goto(URL)
            page.wait_for_selector(".set-item")
            ok, note = test(page)
        except Exception as e:  # どの失敗も NG として数え、残りの項目を続けます
            ok, note = False, "例外 " + str(e).splitlines()[0][:140]
        ok = ok and not errors and not external
        bad += not ok
        print(f"  {'OK' if ok else 'NG'} {test.__name__[2:]:16} {note}", *(["JSエラー", errors] if errors else []), *(["外部", external] if external else []))
        context.close()
    browser.close()
    return bad


def main():
    """引数を読み、選んだブラウザで順に調べます。"""
    global URL
    parser = argparse.ArgumentParser(description="アプリの全機能を、ブラウザで通して確かめます。")
    parser.add_argument("browsers", nargs="*", default=["chromium"], help="chromium firefox webkit")
    parser.add_argument("--url", help="調べる app.html の URL(省くと手元の pages/)")
    args = parser.parse_args()
    URL = args.url or serve()
    with sync_playwright() as playwright:
        bad = sum(run(playwright, name) for name in args.browsers)
    print("すべて OK です。" if bad == 0 else f"{bad} 件の NG があります。")
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
