"""完成した HTML が、このデザインシステムの機械で確かめられる決まりを守っているかを調べます。

使い方:
    python check_page.py ページ.html [ページ.html ...]

調べること(人の目で確かめることは README_kit.md の一覧を使います):
    1. <html lang="ja"> がある
    2. viewport の meta がある(拡大を禁止していない)
    3. <title> がある
    4. すべての <img> に alt がある(飾りの画像は alt="")
    5. 外部の読み込み(http で始まる CSS・JS・画像・フォント)がない
    6. 文字の大きさに 14px 未満を直接書いていない
    7. :focus-visible の決まりがある
    8. prefers-reduced-motion の決まりがある
    9. 見出しが h1 から始まり、段を飛ばしていない
   10. ボタンとリンクに中身(文字か aria-label)がある
   11. id が重複していない
戻り値: 0 = すべて満たす / 1 = 満たさない項目がある
"""

import re
import sys
from html.parser import HTMLParser


class Scan(HTMLParser):
    """HTML を読み、調べるための情報を集めます。"""

    def __init__(self) -> None:
        super().__init__()
        self.lang = None
        self.viewport = None
        self.title = False
        self.imgs_no_alt = 0
        self.external = []
        self.headings = []
        self.ids = []
        self.empty_controls = 0
        self._stack = []  # 中身を調べている button / a

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if "id" in a:
            self.ids.append(a["id"])
        if tag == "html":
            self.lang = a.get("lang")
        elif tag == "meta" and a.get("name") == "viewport":
            self.viewport = a.get("content", "")
        elif tag == "title":
            self.title = True
        elif tag == "img" and "alt" not in a:
            self.imgs_no_alt += 1
        if tag in ("link", "script", "img", "source", "iframe"):
            url = a.get("href") or a.get("src") or ""
            if re.match(r"^(https?:)?//", url):
                self.external.append(url)
        if re.fullmatch(r"h[1-6]", tag):
            self.headings.append(int(tag[1]))
        if tag in ("button", "a"):
            self._stack.append({"label": bool(a.get("aria-label") or a.get("aria-labelledby")), "text": ""})
        elif tag in ("svg", "img") and self._stack and (a.get("aria-label") or a.get("alt")):
            self._stack[-1]["label"] = True

    def handle_endtag(self, tag):
        if tag in ("button", "a") and self._stack:
            s = self._stack.pop()
            if not s["label"] and not s["text"].strip():
                self.empty_controls += 1

    def handle_data(self, data):
        for s in self._stack:
            s["text"] += data


def check(path: str) -> int:
    """1つのファイルを調べ、満たさない項目の数を返します。"""
    html = open(path, encoding="utf-8").read()
    s = Scan()
    s.feed(html)
    css = "\n".join(re.findall(r"<style[^>]*>(.*?)</style>", html, re.S))
    results = [
        ("lang=ja がある", (s.lang or "").startswith("ja")),
        ("viewport があり、拡大を禁止していない",
         bool(s.viewport) and "user-scalable=no" not in s.viewport and "maximum-scale=1" not in s.viewport.replace(" ", "")),
        ("title がある", s.title),
        ("すべての img に alt がある", s.imgs_no_alt == 0),
        ("外部の読み込みがない", not s.external),
        ("14px 未満の文字の大きさを直接書いていない",
         not re.search(r"font-size:\s*(1[0-3]|[0-9])(\.\d+)?px", html)),
        (":focus-visible の決まりがある", ":focus-visible" in css),
        ("prefers-reduced-motion の決まりがある", "prefers-reduced-motion" in css),
        ("見出しが h1 から始まり、段を飛ばしていない",
         bool(s.headings) and s.headings[0] == 1 and all(b - a <= 1 for a, b in zip(s.headings, s.headings[1:]))),
        ("ボタンとリンクに中身がある", s.empty_controls == 0),
        ("id が重複していない", len(s.ids) == len(set(s.ids))),
    ]
    bad = 0
    print(f"== {path}")
    for name, ok in results:
        bad += 0 if ok else 1
        print(f"  {'OK' if ok else 'NG'}  {name}")
    if s.external:
        print("     外部:", ", ".join(s.external[:5]))
    return bad


def main() -> int:
    """引数のファイルを順に調べます。"""
    if len(sys.argv) < 2:
        print(__doc__)
        return 2
    bad = sum(check(p) for p in sys.argv[1:])
    print("すべて満たしています。" if bad == 0 else f"{bad} 件が満たしていません。")
    return 0 if bad == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
