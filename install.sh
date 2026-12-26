#!/usr/bin/env bash
# Installs or updates Sage on Ubuntu or Oracle Linux, x64 or ARM:
#   curl -fsSL https://raw.githubusercontent.com/BokX1/Sage/master/install.sh | sudo bash
#
# Settings, all optional:
#   SAGE_REF=<branch, tag or commit>   which version to install (default: master)
#   SAGE_SOURCE=<folder>               install from a folder on this computer instead of GitHub
#   DISCORD_TOKEN=<token>              skip the question about the token
set -euo pipefail

REPO=BokX1/Sage
NODE=v24.24.0
NODE_x64=dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937
NODE_arm64=b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8

ROOT=/opt/sage
DATA=/var/lib/sage
CONF=/etc/sage/sage.env

say() { printf '%s\n' "$@"; }
die() { printf 'Error: %s\n' "$*" >&2; exit 1; }

# Step 1: get the new version. Its own copy of this script then does the rest, so updates can change how they work.
fetch() {
  local ref=${SAGE_REF:-master} sha id work
  install -d -m 0755 "$ROOT" "$ROOT/releases"
  work=$(mktemp -d "$ROOT/releases/.new-XXXXXX")
  # shellcheck disable=SC2064
  trap "rm -rf '$work'" EXIT
  if [ -n "${SAGE_SOURCE:-}" ]; then
    id=local-$(date +%Y%m%d%H%M%S)
    cp -R "$SAGE_SOURCE"/{src,deploy,package.json,install.sh,.env.example} "$work/"
  else
    sha=$(curl -fsSL --retry 3 -H 'Accept: application/vnd.github.sha' "https://api.github.com/repos/$REPO/commits/$ref") || die "could not find \"$ref\" on GitHub"
    [[ $sha =~ ^[0-9a-f]{40}$ ]] || die 'GitHub gave an unexpected answer'
    id=${sha:0:12}
    if [ "$(basename "$(readlink "$ROOT/current" 2>/dev/null || true)")" = "$id" ]; then
      say "Sage is already up to date ($id)."
      exit 0
    fi
    say "Downloading Sage ($id)"
    curl -fsSL --retry 3 "https://codeload.github.com/$REPO/tar.gz/$sha" | tar -xz --strip-components=1 -C "$work"
  fi
  [ -f "$work/deploy/sage.service" ] || die "\"$ref\" is not a version this installer can use"
  printf '%s\n' "$ref" >"$ROOT/ref"
  chmod 0755 "$work"
  rm -rf "${ROOT:?}/releases/$id"
  mv "$work" "$ROOT/releases/$id"
  trap - EXIT
  exec bash "$ROOT/releases/$id/install.sh" --install "$id"
}

# A private copy of Node, so nothing else on the server is touched.
get_node() {
  local arch=$1 want name work
  [ -x "$ROOT/node/$NODE/bin/node" ] && return
  want=NODE_$arch
  name=node-$NODE-linux-$arch
  say "Downloading Node $NODE"
  install -d -m 0755 "$ROOT/node"
  work=$(mktemp -d "$ROOT/node/.new-XXXXXX")
  # shellcheck disable=SC2064
  trap "rm -rf '$work'" EXIT
  curl -fsSL --retry 3 -o "$work/node.tar.gz" "https://nodejs.org/dist/$NODE/$name.tar.gz"
  printf '%s  %s\n' "${!want}" "$work/node.tar.gz" | sha256sum -c --quiet - || die 'the Node download is damaged or was changed; nothing was installed'
  install -d -m 0755 "$work/$NODE"
  tar -xzf "$work/node.tar.gz" --no-same-owner --strip-components=1 -C "$work/$NODE" "$name/bin/node" "$name/LICENSE"
  "$work/$NODE/bin/node" --version >/dev/null || die 'Node can’t run on this system. Sage needs Ubuntu 20.04 or Oracle Linux 8, or newer.'
  mv "$work/$NODE" "$ROOT/node/$NODE"
  rm -rf "$work"
  trap - EXIT
}

# Writes the settings file once. The keys never appear in a command line, where other users could see them.
settings() {
  local token=${DISCORD_TOKEN:-} key='' line
  [ -f "$CONF" ] && return
  if [ -z "$token" ] && { : </dev/tty; } 2>/dev/null; then
    say ''
    say 'Create a bot at https://discord.com/developers/applications and copy its token from the Bot page.'
    say 'On that page, also turn on "Server Members Intent" and "Message Content Intent".'
    read -rsp 'Bot token (hidden while you paste): ' token </dev/tty; say ''
    read -rsp 'OpenRouter key for AI features (optional, press Enter to skip; others can be added later): ' key </dev/tty; say ''
  fi
  [[ $token$key =~ [[:space:]] ]] && die 'a token or key can’t contain spaces'
  install -d -m 0700 /etc/sage
  (
    umask 077
    while IFS= read -r line; do
      case $line in
        DISCORD_TOKEN=*) printf 'DISCORD_TOKEN=%s\n' "$token" ;;
        OPENROUTER_API_KEY=*) printf 'OPENROUTER_API_KEY=%s\n' "$key" ;;
        *) printf '%s\n' "$line" ;;
      esac
    done <"$1/.env.example" >"$CONF.new"
    mv "$CONF.new" "$CONF"
  )
}

# Step 2: put the downloaded version to work.
install_release() {
  local id=$1 dir=$ROOT/releases/$1 arch=$2 before now
  before=$(readlink "$ROOT/current" 2>/dev/null || true)
  get_node "$arch"
  ln -sfn "$ROOT/node/$NODE" "$dir/node"
  chown -R root:root "$dir"
  chmod -R u=rwX,go=rX "$dir"
  if command -v restorecon >/dev/null; then restorecon -R "$ROOT" || true; fi

  id -u sage >/dev/null 2>&1 || useradd --system --user-group --home-dir "$DATA" --shell /usr/sbin/nologin sage
  install -d -m 0750 -o sage -g sage "$DATA" "$DATA/backups" "$DATA/cache"
  settings "$dir"

  # Loads every part of the new version. This also saves the converted code, so the first start is a light one.
  local env=() line
  while IFS= read -r line; do line=${line#Environment=}; line=${line#\"}; env+=("${line%\"}"); done < <(grep '^Environment=' "$dir/deploy/sage.service")
  (cd / && runuser -u sage -- env "${env[@]}" "$dir/node/bin/node" "$dir/src/main.ts" --check >/dev/null) || die 'the new version does not work on this server; nothing was changed'

  if [ -n "$before" ] && [ "$before" != "$dir" ]; then
    printf '%s\n' "$before" >"$dir/previous"
    if [ -f "$DATA/sage.db" ]; then
      say 'Backing up the database'
      (cd / && runuser -u sage -- "$dir/node/bin/node" --disable-warning=ExperimentalWarning "$dir/deploy/db.mjs" backup "$DATA/sage.db" "$DATA/backups" "before-$id" >/dev/null)
    fi
  fi
  ln -sfn "$dir" "$ROOT/current"
  if [ -e /usr/bin/sage ] && [ "$(readlink /usr/bin/sage)" != "$ROOT/current/deploy/sage" ]; then
    say "Another program already uses the name \"sage\". Use $ROOT/current/deploy/sage instead."
  else ln -sfn "$ROOT/current/deploy/sage" /usr/bin/sage; fi
  chmod 0755 "$dir/deploy/sage"

  if ! grep -Eq '^DISCORD_TOKEN=.+' "$CONF"; then
    install -m 0644 "$dir"/deploy/sage{,-backup}.service "$dir/deploy/sage-backup.timer" /etc/systemd/system/
    systemctl daemon-reload
    systemctl enable --quiet sage
    systemctl enable --quiet --now sage-backup.timer
    say 'Sage is installed but has no bot token yet. Add it with: sudo sage config'
    return
  fi
  say 'Starting Sage'
  if ! "$dir/deploy/sage" _switch; then
    if [ -n "$before" ] && [ "$before" != "$dir" ]; then
      say 'The new version did not connect to Discord. Going back.'
      "$dir/deploy/sage" rollback --yes
      exit 1
    fi
    systemctl enable --quiet sage sage-backup.timer
    die 'Sage is installed but could not connect to Discord. Check the lines above, then run: sudo sage config'
  fi
  systemctl enable --quiet sage
  systemctl enable --quiet --now sage-backup.timer

  # Keep this version, the one before it, and the Node versions they use.
  now=$(cat "$dir/previous" 2>/dev/null || true)
  local old
  for old in "$ROOT"/releases/*; do [ "$old" = "$dir" ] || [ "$old" = "$now" ] || rm -rf "$old"; done
  for old in "$ROOT"/node/*; do
    ls -l "$ROOT"/releases/*/node | grep -qF -- "-> $old" || rm -rf "$old"
  done
  say ''
  say "Sage is running ($id)."
  local invite
  invite=$(journalctl -u sage -n 20 -o cat --no-pager | grep -o 'https://discord.com/oauth2/[^ ]*' | tail -1 || true)
  if [ -n "$invite" ]; then say 'Invite it to your server:' "  $invite"; fi
  say 'Then, in Discord: /setup creates the staff channels, and /help shows the rest.'
  say 'On this server: sage status, sage logs, sage update, sage help.'
}

main() {
  local arch tool
  [ "$(uname -s)" = Linux ] || die 'this installer is for Linux'
  [ "$(id -u)" = 0 ] || die 'run this with sudo'
  for tool in curl tar gzip sha256sum systemctl useradd runuser; do command -v "$tool" >/dev/null || die "\"$tool\" is missing; install it first"; done
  case $(uname -m) in
    x86_64) arch=x64 ;;
    aarch64 | arm64) arch=arm64 ;;
    *) die "$(uname -m) processors are not supported" ;;
  esac
  if [ "${1:-}" = --install ]; then install_release "$2" "$arch"; else fetch; fi
}

# Everything is inside functions, so a download that breaks off halfway runs nothing.
main "$@"
