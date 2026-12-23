# CSV Quiz Web

試験や資格の勉強をしている人のための、クイズの作成・復習サイトです。
AI や表計算ソフトで作った問題(CSV)を読み込んで遊べます。間違えた問題は「モヤ」になって残り、正解すると晴れます。登録は不要です。

- 紹介ページ: <https://c0c25027.github.io/csv-quiz-web/>
- クイズアプリ: <https://c0c25027.github.io/csv-quiz-web/app.html>

![クイズの画面。正解して、上の空が晴れました。正解と解説、次の問題へ進むボタンが表示されています。](pages/assets/app-screen.png)

## できること

- CSV の問題を読み込んで解けます(UTF-8 と Shift_JIS)。答えるたびに、正解と解説が出ます。
- 最近間違えた問題だけを出せます。正解すると外れます。
- 続けて正解するとコンボになり、得点が伸びます。結果にはランクが付き、経験値でレベルが上がります。
- BGM、効果音、演出の有無を選べます。音は、利用者が選ぶまで鳴りません。
- まだ出ていない問題を先に出します。同じ `group` の問題は、続けて出します。
- 途中でやめても、続きから解けます。
- 複数の問題セットを登録し、2つを1つにまとめられます。
- 問題と成績を、バックアップのファイルに書き出して、ほかの端末で復元できます。

問題と成績は、お使いのブラウザの中だけに保存します。サーバーには送りません。

## 使い方

[利用者マニュアル](docs/user-manual.md)をご覧ください。

## 手元で動かす

必要なものは Python 3 と、テスト用の Node.js 22 以上です。サイトにビルドの手順はありません。

```bash
git clone https://github.com/c0c25027/csv-quiz-web.git
cd csv-quiz-web
python3 -m http.server 8000 --directory pages
```

<http://localhost:8000> を開きます。

### テスト

```bash
# 単体テスト、HTML、配色、preview/ の検査
bash scripts/test.sh

# ブラウザで全機能を通す検査(最初に1回だけ、上の2行で準備します)
pip install -r tests/e2e/requirements.txt
playwright install chromium firefox webkit
python3 tests/e2e/walk.py chromium firefox webkit
```

## 構成

```text
.
├── pages/                  # 公開するサイト(この中だけが GitHub Pages に配信されます)
│   ├── index.html          # 紹介ページ(使い方、AI に送る文章、CSV の書き方)
│   ├── app.html            # クイズアプリ
│   └── assets/             # CSS、JavaScript、画像
├── preview/                # 紹介ページとアプリを1つにまとめた HTML(pages/ から自動で作ります)
├── tests/                  # 単体テストと、ブラウザでの通し検査(e2e/)
├── tools/                  # 配色と HTML の検査、配色の正本、preview/ を作る道具
├── scripts/                # テストの実行、CI で使う検査ツールの導入
├── docs/                   # 利用者マニュアルと運用マニュアル
├── HANDOFF.md              # 開発を引き継ぐための説明(決まり、修正済みの不具合)
└── .github/                # CI、Pages への配信、報告と貢献の案内
```

公開と変更の手順は[運用マニュアル](docs/operations-manual.md)、貢献のしかたは[CONTRIBUTING](.github/CONTRIBUTING.md)にあります。

## ライセンス

[MIT License](LICENSE)
