# 運用マニュアル

## 1. 公開のしくみ

- GitHub Pages に配信するのは `pages/` だけです。サーバーの処理と、外部の CSS・フォント・スクリプトは使いません。
- `main` に push して `pages/` が変わると、`.github/workflows/pages.yml` が配信します。

## 2. 最初の設定

1. **Settings > Pages > Build and deployment > Source** を **GitHub Actions** にします。
2. **Settings** のセキュリティの設定で、**Private vulnerability reporting** を有効にします(`SECURITY.md` がこの機能を案内しているためです)。

## 3. 変更するとき

1. `pages/` を直します。
2. `python3 tools/build_preview.py` で `preview/` を作り直します。
3. `bash scripts/test.sh` と `python3 tests/e2e/walk.py chromium firefox webkit` を通します。準備の手順は README にあります。
4. 幅 320・390・768・844・1280・2560px の画面を目で見ます。
5. `CHANGELOG.md` に書いて push し、Actions の「CI」と「GitHub Pages」の成功を確かめます。

紹介ページの画面の写真(`pages/assets/app-screen.png`)は手で撮っています。問題の画面を変えたら、撮り直します。

## 4. 元に戻すとき

問題のあるコミットを `git revert` で取り消して push すると、前の内容が配信されます。利用者のデータは各自のブラウザにあるため、影響しません。
保存の形式(`pages/assets/app.js` の `Storage`)を変えるときは、前の版で保存したデータを読めることを確かめます。

## 5. 更新

- GitHub Actions と Playwright は、Dependabot が週に1回、更新を提案します。
- `scripts/ci_tools.sh` の検査ツールは、版とチェックサムを手で書き換えます。
