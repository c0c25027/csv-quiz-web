"""デザイントークンの色の組み合わせが、WCAG 2.2 のコントラスト比を満たすかを確かめます。

使い方:
    python3 tools/check_contrast.py [tokens.json のパス]

基準(WCAG 2.2):
    - 文字: 4.5:1 以上(1.4.3。大きな文字は 3:1 でよいが、このデザインシステムでは文字はすべて 4.5:1 にそろえます)
    - 部品の見分けに必要な線・状態: 3:1 以上(1.4.11)
戻り値:
    0: すべて満たす / 1: 満たさない組み合わせがある
"""

import json
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
DEFAULT = HERE / "design-tokens.tokens.json"

# (前景, 背景, 必要な比, 用途)
PAIRS = [
    ("text", "bg", 4.5, "本文"),
    ("text", "surface", 4.5, "パネルの本文"),
    ("text", "raised", 4.5, "入力欄・ボタンの文字"),
    ("text-muted", "bg", 4.5, "補助の文字"),
    ("text-muted", "surface", 4.5, "パネルの補助の文字"),
    ("text-muted", "raised", 4.5, "入力欄の補助の文字"),
    ("accent-text", "bg", 4.5, "リンク・強調の文字"),
    ("accent-text", "surface", 4.5, "パネルのリンク"),
    ("on-accent", "accent", 4.5, "主ボタンの文字"),
    ("danger", "bg", 4.5, "エラーの文字"),
    ("danger", "surface", 4.5, "パネルのエラーの文字"),
    ("success", "bg", 4.5, "完了の文字"),
    ("success", "surface", 4.5, "パネルの完了の文字"),
    ("line-strong", "bg", 3.0, "入力欄・ボタンの枠"),
    ("line-strong", "surface", 3.0, "パネルの中の枠"),
    ("focus", "bg", 3.0, "フォーカスの枠"),
    ("focus", "surface", 3.0, "パネルの中のフォーカスの枠"),
    ("accent-edge", "bg", 3.0, "主ボタンの縁取り(面の形の見分け)"),
    ("accent-edge", "surface", 3.0, "パネルの中の主ボタンの縁取り"),
]


def luminance(hex_code: str) -> float:
    """相対輝度を計算します(WCAG の定義)。"""
    h = hex_code.lstrip("#")
    vals = []
    for i in (0, 2, 4):
        c = int(h[i : i + 2], 16) / 255
        vals.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    r, g, b = vals
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def ratio(a: str, b: str) -> float:
    """2色のコントラスト比を返します。"""
    la, lb = sorted((luminance(a), luminance(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


def main() -> int:
    """全組み合わせを計算し、表を出します。"""
    path = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT
    colors = json.loads(path.read_text())["color"]
    bad = 0
    for theme in colors:
        group = colors[theme]
        print(f"== {theme}")
        for fg, bg, need, use in PAIRS:
            r = ratio(group[fg]["$value"]["hex"], group[bg]["$value"]["hex"])
            ok = r >= need
            bad += 0 if ok else 1
            mark = "OK  " if ok else "NG  "
            print(f"  {mark}{r:5.2f}:1 (必要 {need}:1)  {fg} / {bg}  {use}")
    print("すべて満たしています。" if bad == 0 else f"{bad} 件が基準を満たしていません。")
    return 0 if bad == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
