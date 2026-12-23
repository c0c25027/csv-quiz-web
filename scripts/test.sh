#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "==> Running unit tests (Node.js)"
node --test tests/quiz-core.test.mjs tests/game-core.test.mjs

echo "==> Checking static site HTML structure under pages/"
python3 - <<'PY'
from html.parser import HTMLParser
from pathlib import Path
import sys

class PageAudit(HTMLParser):
    def __init__(self):
        super().__init__()
        self.lang = None
        self.has_title = False
        self.ids = set()
        self.dup_ids = []
        self.external_assets = []
        self.headings = []

    def handle_starttag(self, tag, attrs):
        d = dict(attrs)
        if tag == 'html':
            self.lang = d.get('lang')
        elif tag == 'title':
            self.has_title = True
        if 'id' in d:
            if d['id'] in self.ids:
                self.dup_ids.append(d['id'])
            self.ids.add(d['id'])
        if tag in ('link', 'script', 'img', 'source', 'iframe'):
            url = d.get('href') or d.get('src') or ''
            if url.startswith(('http://', 'https://', '//')):
                self.external_assets.append((tag, url))
        if tag in ('h1', 'h2', 'h3', 'h4', 'h5', 'h6'):
            self.headings.append(int(tag[1]))

errors = []
for rel in ('pages/index.html', 'pages/app.html'):
    p = Path(rel)
    if not p.exists():
        errors.append(f"Missing {rel}")
        continue
    audit = PageAudit()
    audit.feed(p.read_text(encoding='utf-8'))
    if audit.lang != 'ja':
        errors.append(f"{rel}: lang must be 'ja' (got {audit.lang!r})")
    if not audit.has_title:
        errors.append(f"{rel}: missing <title>")
    if audit.dup_ids:
        errors.append(f"{rel}: duplicate IDs: {audit.dup_ids}")
    if audit.external_assets:
        errors.append(f"{rel}: external resources disallowed: {audit.external_assets}")
    if not audit.headings or audit.headings[0] != 1:
        errors.append(f"{rel}: headings must start at h1")
    for prev, cur in zip(audit.headings, audit.headings[1:]):
        if cur > prev + 1:
            errors.append(f"{rel}: skipped heading level h{prev} -> h{cur}")

if errors:
    for e in errors:
        print("ERROR:", e, file=sys.stderr)
    sys.exit(1)

print("HTML audit passed for pages/index.html and pages/app.html.")
PY

echo "==> Checking color contrast (WCAG 2.2 AA)"
python3 tools/check_contrast.py | tail -n 1

echo "==> Checking preview/"
python3 tools/build_preview.py --check
python3 tools/check_page.py preview/csv-quiz-web.html

echo "All checks passed."
