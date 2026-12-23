#!/usr/bin/env bash
# =====================================================================
# ci_tools.sh
#
# 目的:
#   検査に使うツールを、版とチェックサムを固定して導入します。
#   CI が使います。Linux(x86_64)のローカル環境でも使えます。
#
# 使い方:
#   bash scripts/ci_tools.sh install shellcheck actionlint gitleaks
#   bash scripts/ci_tools.sh path        導入先のディレクトリを出力します
#
# 動作:
#   - 導入先は .tools/bin/ です(環境変数 PT_TOOLS_DIR で変えられます。.gitignore の対象です)。
#   - ダウンロードしたファイルの SHA-256 が、下の表と一致しなければ失敗します。
#   - 版を上げるときは、下の表の版とチェックサムを一緒に書き換えます
#     (Dependabot はこのファイルを更新しません)。
#   - Linux(x86_64)以外では、各ツールの公式の方法で導入してください。
#
# 戻り値:
#   0: 完了 / 1: 未対応の環境、ダウンロードの失敗、チェックサムの不一致 / 2: 使い方の誤り
# =====================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# 公開版の CI でも使うため、プロダクト側の scripts/ に置いています
# shellcheck source-path=SCRIPTDIR
source "$SCRIPT_DIR/lib/common.sh"

# ---------------------------------------------------------------------
# tool_spec: ツールの取得元とチェックサムを出力します。
#   引数: $1 ツール名
#   出力: 「URL SHA-256 アーカイブ内のパス」(空白区切り)
#   戻り値: 0 対応している / 1 対応していないツール名
# ---------------------------------------------------------------------
tool_spec() {
  case "$1" in
    shellcheck)
      echo "https://github.com/koalaman/shellcheck/releases/download/v0.11.0/shellcheck-v0.11.0.linux.x86_64.tar.xz" \
        "8c3be12b05d5c177a04c29e3c78ce89ac86f1595681cab149b65b97c4e227198" \
        "shellcheck-v0.11.0/shellcheck"
      ;;
    actionlint)
      echo "https://github.com/rhysd/actionlint/releases/download/v1.7.12/actionlint_1.7.12_linux_amd64.tar.gz" \
        "8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8" \
        "actionlint"
      ;;
    gitleaks)
      echo "https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz" \
        "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb" \
        "gitleaks"
      ;;
    *) return 1 ;;
  esac
}

# ---------------------------------------------------------------------
# tools_dir: 導入先のディレクトリ(絶対パス)を出力します。
# ---------------------------------------------------------------------
tools_dir() {
  echo "${PT_TOOLS_DIR:-$(pt_root)/.tools/bin}"
}

# ---------------------------------------------------------------------
# install_tool: ツールを1つダウンロードし、チェックサムを確認して導入します。
#   引数: $1 ツール名
#   戻り値: 失敗した場合は、理由を出して終了コード1で終了します
# ---------------------------------------------------------------------
install_tool() {
  local name="$1" spec url sum member dest work archive actual
  spec="$(tool_spec "$name")" || pt_die 2 "対応していないツールです: ${name}"
  read -r url sum member <<<"$spec"
  dest="$(tools_dir)"
  work="$(mktemp -d)"
  archive="${work}/$(basename "$url")"

  pt_info "導入: ${name}($(basename "$url"))"
  curl -fsSL --retry 3 -o "$archive" "$url" || {
    rm -rf "$work"
    pt_die 1 "ダウンロードに失敗しました: ${url}"
  }
  actual="$(sha256sum "$archive" | cut -d' ' -f1)"
  if [[ "$actual" != "$sum" ]]; then
    rm -rf "$work"
    pt_die 1 "${name} のチェックサムが一致しません(期待 ${sum} / 実際 ${actual})"
  fi
  tar -xf "$archive" -C "$work" "$member"
  mkdir -p "$dest"
  install -m 0755 "${work}/${member}" "${dest}/${name}"
  rm -rf "$work"
}

# ---------------------------------------------------------------------
# main: サブコマンドを振り分けます。
#   引数: install <ツール>... | path
# ---------------------------------------------------------------------
main() {
  case "${1:-}" in
    path)
      tools_dir
      ;;
    install)
      shift
      [[ $# -gt 0 ]] || pt_die 2 "導入するツールを指定してください(shellcheck / actionlint / gitleaks)"
      if [[ "$(uname -s)-$(uname -m)" != "Linux-x86_64" ]]; then
        pt_die 1 "このスクリプトは Linux(x86_64)専用です。各ツールの公式の方法で導入してください。"
      fi
      local name
      for name in "$@"; do install_tool "$name"; done
      pt_info "導入先: $(tools_dir)(PATH に追加してください)"
      ;;
    *)
      echo "usage: bash scripts/ci_tools.sh install <shellcheck|actionlint|gitleaks>... | path" >&2
      exit 2
      ;;
  esac
}

main "$@"
