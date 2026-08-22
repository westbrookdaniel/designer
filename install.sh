#!/usr/bin/env bash
# designer installer — clones the repo to ~/.designer, builds the binary,
# and adds it to your PATH.
set -euo pipefail

DIR="${DESIGNER_HOME:-$HOME/.designer}"
REPO="https://github.com/westbrookdaniel/designer.git"

if ! command -v bun >/dev/null 2>&1; then
  echo "✗ bun is required: https://bun.sh"
  exit 1
fi

if [ -d "$DIR/.git" ]; then
  echo "→ updating existing install at $DIR"
  git -C "$DIR" pull --ff-only || {
    echo "pull failed, resetting to origin/main"
    git -C "$DIR" fetch origin && git -C "$DIR" reset --hard origin/main
  }
else
  echo "→ cloning into $DIR"
  git clone "$REPO" "$DIR"
fi

cd "$DIR"
echo "→ installing dependencies"
bun install

echo "→ compiling binary"
bun run build

# PATH setup
case ":$PATH:" in
  *":$DIR:"*) ;;
  *)
    case "${SHELL:-}" in
      *bash*) RC="$HOME/.bashrc" ;;
      *)      RC="$HOME/.zshrc" ;;
    esac
    printf '\n# designer\nexport PATH="%s:$PATH"\n' "$DIR" >>"$RC"
    echo "→ added $DIR to PATH in $RC (open a new shell or: source $RC)"
    ;;
esac

echo ""
echo "✓ installed. try:"
echo "  designer --help"
echo "  mkdir -p ~/my-designs && cd ~/my-designs && designer serve --open"
