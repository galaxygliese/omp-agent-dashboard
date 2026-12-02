#!/usr/bin/env bash
# OMP Agent Dashboard installer (macOS).
#
#   curl -fsSL https://raw.githubusercontent.com/galaxygliese/omp-agent-dashboard/main/install.sh | bash
#
# Builds the app from source, installs it to /Applications (or ~/Applications), links the
# `omp-dash` CLI into ~/.local/bin, and adds the agent-dashboard plugin to Claude Code and omp.
# Env: OMP_DASH_SRC (checkout dir), OMP_DASH_REF (git ref), OMP_DASH_NO_PLUGINS=1, OMP_DASH_NO_OPEN=1
set -euo pipefail

REPO_URL="https://github.com/galaxygliese/omp-agent-dashboard.git"
APP_NAME="OMP Agent Dashboard"
MARKETPLACE="omp-agent-dashboard"
PLUGIN="agent-dashboard@$MARKETPLACE"

say() { printf '\033[34m◆\033[0m %s\n' "$*"; }
ok() { printf '\033[32m✔\033[0m %s\n' "$*"; }
warn() { printf '\033[33m!\033[0m %s\n' "$*"; }
die() {
	printf '\033[31m✘\033[0m %s\n' "$*" >&2
	exit 1
}

[ "$(uname -s)" = Darwin ] || die "The desktop app is macOS-only. On other systems run the server directly: bun src/server/index.ts serve"

if ! xcode-select -p >/dev/null 2>&1; then
	xcode-select --install >/dev/null 2>&1 || true
	die "Xcode Command Line Tools are required (swiftc). Finish the install dialog, then re-run this command."
fi
command -v git >/dev/null || die "git is required"

if ! command -v bun >/dev/null; then
	if [ ! -x "$HOME/.bun/bin/bun" ]; then
		say "Installing Bun"
		curl -fsSL https://bun.sh/install | bash >/dev/null
	fi
	export PATH="$HOME/.bun/bin:$PATH"
fi

# Build from the current checkout when run inside one; otherwise keep a managed clone.
if [ -f package.json ] && grep -q '"name": "omp-agent-dashboard"' package.json; then
	SRC="$(pwd)"
else
	SRC="${OMP_DASH_SRC:-$HOME/.omp-dash/src}"
	if [ -d "$SRC/.git" ]; then
		say "Updating $SRC"
		git -C "$SRC" fetch --quiet --depth 1 origin "${OMP_DASH_REF:-main}"
		git -C "$SRC" checkout --quiet --force FETCH_HEAD
	else
		say "Cloning into $SRC"
		mkdir -p "$(dirname "$SRC")"
		git clone --quiet --depth 1 --branch "${OMP_DASH_REF:-main}" "$REPO_URL" "$SRC"
	fi
fi

cd "$SRC"
bash scripts/build-app.sh

DEST=/Applications
[ -w "$DEST" ] || DEST="$HOME/Applications"
mkdir -p "$DEST"
say "Installing to $DEST"
osascript -e "quit app \"$APP_NAME\"" >/dev/null 2>&1 || true
# A server from a previous install would keep serving the old UI.
pkill -f "$APP_NAME.app/Contents/Resources/omp-dash serve" >/dev/null 2>&1 || true
rm -rf "$DEST/$APP_NAME.app"
cp -R "dist/$APP_NAME.app" "$DEST/"
ok "Installed $DEST/$APP_NAME.app"

mkdir -p "$HOME/.local/bin"
ln -sf "$DEST/$APP_NAME.app/Contents/Resources/omp-dash" "$HOME/.local/bin/omp-dash"
ok "Linked CLI: ~/.local/bin/omp-dash"
case ":$PATH:" in
*":$HOME/.local/bin:"*) ;;
*) warn "~/.local/bin is not on your PATH; add: export PATH=\"\$HOME/.local/bin:\$PATH\"" ;;
esac

if [ "${OMP_DASH_NO_PLUGINS:-}" != 1 ]; then
	if command -v claude >/dev/null; then
		say "Adding the Claude Code plugin"
		claude plugin marketplace remove "$MARKETPLACE" >/dev/null 2>&1 || true
		if claude plugin marketplace add "$SRC" >/dev/null 2>&1 && claude plugin install "$PLUGIN" >/dev/null 2>&1; then
			ok "Claude Code: /delegate, /dashboard, live session hooks"
		else
			warn "Claude Code plugin install failed; run: claude plugin marketplace add $SRC && claude plugin install $PLUGIN"
		fi
	fi
	if command -v omp >/dev/null; then
		say "Adding the omp plugin"
		omp plugin marketplace remove "$MARKETPLACE" >/dev/null 2>&1 || true
		if omp plugin marketplace add "$SRC" >/dev/null 2>&1 && omp plugin install "$PLUGIN" --force >/dev/null 2>&1; then
			ok "omp: /delegate, /dashboard, live session extension"
		else
			warn "omp plugin install failed; run: omp plugin marketplace add $SRC && omp plugin install $PLUGIN"
		fi
	fi
fi

ok "Done. Launch \"$APP_NAME\" from Launchpad or run: omp-dash open"
[ "${OMP_DASH_NO_OPEN:-}" = 1 ] || open "$DEST/$APP_NAME.app"
