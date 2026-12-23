"""紹介ページとアプリを1つの HTML にまとめ、preview/csv-quiz-web.html を作ります。

使い方:
    python3 tools/build_preview.py           作り直します
    python3 tools/build_preview.py --check   pages/ と一致しているかだけを調べます

動作:
    CSS・JavaScript・画像を HTML の中に入れます。ページの間のリンクは、同じファイルの中での切り替えにします。
    preview/ は手で直さず、pages/ を直してからこの道具で作り直します。
戻り値: 0 = 完了、または一致 / 1 = 一致しない
"""

import base64
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PAGES = ROOT / "pages"
OUTPUT = ROOT / "preview" / "csv-quiz-web.html"

SWITCH = """
(function () {
  'use strict';
  // ページの間のリンクを、同じファイルの中での切り替えにします
  document.addEventListener('click', e => {
    const link = e.target.closest('a[href^="./index.html"], a[href^="./app.html"]');
    if (!link) return;
    e.preventDefault();
    const [page, anchor] = link.getAttribute('href').split('#');
    document.getElementById('guidePage').hidden = page !== './index.html';
    document.getElementById('appPage').hidden = page !== './app.html';
    const target = anchor && document.getElementById(anchor);
    if (target) target.scrollIntoView();
    else window.scrollTo(0, 0);
  });
})();
"""


def data_uri(path: Path) -> str:
    """画像を、HTML に埋め込める文字列に変えます。"""
    mime = {".png": "image/png", ".svg": "image/svg+xml"}[path.suffix]
    return f"data:{mime};base64,{base64.b64encode(path.read_bytes()).decode()}"


def body_of(html: str) -> str:
    """HTML から、script を除いた body の中身を取り出し、画像を埋め込みます。"""
    body = re.search(r"<body>(.*)</body>", html, re.S).group(1)
    body = re.sub(r'\s*<script src="[^"]+"></script>', "", body)
    return re.sub(r'src="\./(assets/[^"]+)"', lambda m: f'src="{data_uri(PAGES / m.group(1))}"', body)


def build() -> str:
    """1つにまとめた HTML を返します。"""
    guide = (PAGES / "index.html").read_text(encoding="utf-8")
    app = (PAGES / "app.html").read_text(encoding="utf-8")
    css = "\n".join((PAGES / p).read_text(encoding="utf-8") for p in re.findall(r'href="\./(assets/[^"]+\.css)"', app))
    # 両方のページで使うものは、1回だけ入れます(順番は保ちます)
    scripts = list(dict.fromkeys(re.findall(r'<script src="\./([^"]+)"', guide) + re.findall(r'<script src="\./([^"]+)"', app)))
    code = "".join(f"<script>\n{(PAGES / p).read_text(encoding='utf-8')}</script>\n" for p in scripts)
    title = re.search(r"<title>.*?</title>", guide).group(0)
    guide_body = body_of(guide).replace("main-content", "guide-content")
    return f"""<!DOCTYPE html>
<!-- tools/build_preview.py が pages/ から作ったファイルです。直接は直しません。 -->
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
{title}
<link rel="icon" href="{data_uri(PAGES / 'assets/icon.svg')}">
<style>
{css}</style>
</head>
<body>
<div id="guidePage">{guide_body}</div>
<div id="appPage" hidden>{body_of(app)}</div>
{code}<script>{SWITCH}</script>
</body>
</html>
"""


def main() -> int:
    """作り直すか、--check なら一致を調べます。"""
    html = build()
    if "--check" in sys.argv[1:]:
        if OUTPUT.exists() and OUTPUT.read_text(encoding="utf-8") == html:
            print("preview/ は pages/ と一致しています。")
            return 0
        print("preview/ が古くなっています。python3 tools/build_preview.py で作り直してください。", file=sys.stderr)
        return 1
    OUTPUT.parent.mkdir(exist_ok=True)
    OUTPUT.write_text(html, encoding="utf-8")
    print(f"作りました: {OUTPUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
