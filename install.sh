#!/bin/sh
# Install the skills into Claude Code (default ~/.claude/skills) or any agent's skill folder.
# Usage: sh install.sh [target-dir] [skill ...]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
TARGET=${1:-$HOME/.claude/skills}
[ $# -gt 0 ] && shift
SKILLS=${*:-$(ls "$HERE/src")}
for name in $SKILLS; do
  src="$HERE/src/$name"; dst="$TARGET/$name"
  [ -d "$src" ] || { echo "no such skill: $name" >&2; exit 1; }
  mkdir -p "$dst"
  cp -R "$src/." "$dst/"
  find "$dst" -name '*.md' -exec sed -i.bak "s#{{SKILL_DIR}}#$dst#g" {} + && find "$dst" -name '*.md.bak' -delete
  echo "installed $name -> $dst"
done
