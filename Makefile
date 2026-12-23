.PHONY: help serve test e2e preview

help:
	@echo "利用可能なターゲット:"
	@echo "  make serve  - pages/ をローカル HTTP サーバー (http://localhost:8000) で起動"
	@echo "  make test   - 単体テスト、HTML、配色、preview/ の検査を実行"
	@echo "  make e2e    - Chromium で全機能を通す(準備は README)"
	@echo "  make preview - preview/ を pages/ から作り直す"

serve:
	python3 -m http.server 8000 --directory pages

test:
	bash scripts/test.sh

e2e:
	python3 tests/e2e/walk.py

preview:
	python3 tools/build_preview.py
