#!/usr/bin/env bash
# Deploy NoteFlare from a shell, on this machine or over SSH.
#
#   scripts/deploy.sh              fetch main, show what's new, check, deploy
#   scripts/deploy.sh --yes        the same without asking (for scripts and cron)
#   scripts/deploy.sh --rollback   put the previous Worker version back
#
# From another computer:  ssh -t <server> 'cd ~/noteflare && scripts/deploy.sh'
#
# Credentials come from ~/.config/noteflare/deploy.env (or $NOTEFLARE_DEPLOY_ENV),
# which sets CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID. Without that file,
# Wrangler's own login is used. See "Deploy from a shell" in the README.
set -euo pipefail

cd "$(dirname "$0")/.."

BRANCH=main
# The commit last deployed from this clone. A local ref: never pushed, not a tag.
DEPLOYED_REF=refs/noteflare/deployed
# Changes that deserve a read before every deploy: this code sees the passphrase or guards the server.
SENSITIVE=(packages/client/src src/lib/crypto.ts src/lib/vault.tsx src/lib/passkeys.ts src/lib/share.ts src/sw worker public/_headers wrangler.jsonc package.json bun.lock)

YES=0
MODE=deploy
for arg in "$@"; do
  case "$arg" in
    -y | --yes) YES=1 ;;
    --rollback) MODE=rollback ;;
    -h | --help)
      sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "deploy: unknown option $arg (see --help)" >&2
      exit 2
      ;;
  esac
done

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
fail() {
  printf 'deploy: %s\n' "$*" >&2
  exit 1
}
confirm() {
  [ "$YES" = 1 ] && return 0
  [ -t 0 ] || fail "can't ask \"$1\" without a terminal. Use ssh -t, or pass --yes."
  local answer
  read -r -p "$1 [y/N] " answer
  [[ "$answer" =~ ^[Yy] ]] || fail "stopped; nothing was deployed."
}

command -v bun > /dev/null || fail "bun is not installed (https://bun.sh)."

# One deploy at a time.
exec 9> "$(git rev-parse --git-dir)/noteflare-deploy.lock"
if command -v flock > /dev/null; then flock -n 9 || fail "another deploy is running."; fi

# ---------------------------------------------------------------- credentials

ENV_FILE="${NOTEFLARE_DEPLOY_ENV:-$HOME/.config/noteflare/deploy.env}"
if [ -f "$ENV_FILE" ]; then
  mode=$(stat -c %a "$ENV_FILE" 2> /dev/null || stat -f %Lp "$ENV_FILE")
  [ "${mode: -2}" = 00 ] || fail "$ENV_FILE can be read by other users. Run: chmod 600 $ENV_FILE"
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
fi
if [ -z "${CLOUDFLARE_API_TOKEN:-}" ] && bunx wrangler whoami 2>&1 | grep -q 'You are not authenticated'; then
  fail "no Cloudflare credentials. Create $ENV_FILE (see the README), or run: bunx wrangler login"
fi

# ---------------------------------------------------------------- rollback

if [ "$MODE" = rollback ]; then
  say "Roll the Worker back to its previous version"
  echo "Only the Worker's code and settings go back. Database migrations stay applied."
  confirm "Roll back?"
  args=(--message "Rolled back with scripts/deploy.sh")
  [ "$YES" = 1 ] && args+=(--yes)
  bunx wrangler rollback "${args[@]}"
  # The deployed commit is no longer known; the next deploy lists recent commits instead.
  git update-ref -d "$DEPLOYED_REF" 2> /dev/null || true
  say "Rolled back."
  exit 0
fi

# ---------------------------------------------------------------- what would be deployed

[ -z "$(git status --porcelain)" ] || fail "this clone has uncommitted changes. Commit or stash them first: only committed code is deployed."
current=$(git rev-parse --abbrev-ref HEAD)
[ "$current" = "$BRANCH" ] || fail "this clone is on $current. Deploys run from $BRANCH: git checkout $BRANCH"

say "Fetching $BRANCH"
git fetch --quiet origin "$BRANCH"
target=$(git rev-parse FETCH_HEAD)
git merge-base --is-ancestor HEAD "$target" || fail "local $BRANCH has commits that aren't on origin/$BRANCH. Push them, or reset to origin/$BRANCH."

deployed=$(git rev-parse -q --verify "$DEPLOYED_REF" || true)
short=$(git rev-parse --short "$target")

if [ "$deployed" = "$target" ]; then
  echo "$short is already deployed; nothing new on $BRANCH."
  confirm "Deploy it again anyway?"
elif [ -n "$deployed" ] && git merge-base --is-ancestor "$deployed" "$target"; then
  range="$deployed..$target"
  say "New since the last deploy ($(git rev-parse --short "$deployed") → $short)"
  git --no-pager log --oneline --no-decorate "$range"
  git --no-pager diff --stat "$range" | tail -n 1
  sensitive=$(git diff --name-only "$range" -- "${SENSITIVE[@]}")
  if [ -n "$sensitive" ]; then
    say "Read these before deploying: this code sees your passphrase or guards the server"
    printf '  %s\n' $sensitive
    echo "  git diff $(git rev-parse --short "$deployed") $short -- <file>"
  fi
  migrations=$(git diff --name-only --diff-filter=A "$range" -- migrations)
  if [ -n "$migrations" ]; then
    say "New database migrations (applied before the new code goes live)"
    printf '  %s\n' $migrations
  fi
  confirm "Deploy $short?"
else
  say "Deploying $short"
  echo "(No earlier deploy from this clone is recorded. The last 10 commits:)"
  git --no-pager log --oneline --no-decorate -10 "$target"
  confirm "Deploy $short?"
fi

git merge --ff-only --quiet "$target"

# ---------------------------------------------------------------- check, build, deploy

say "Installing dependencies"
bun install --frozen-lockfile

say "Type-checking and testing"
bun run typecheck
bun run test

say "Building"
bun run build

# Migrations go first: the code being replaced keeps working with new tables (migrations only
# add), while the new code may need them from its first request. `bun run deploy` does these
# the other way round only because a brand-new deployment has no database until its first deploy.
say "Applying database migrations"
CI=1 bunx wrangler d1 migrations apply DB --remote

say "Deploying the Worker"
bunx wrangler deploy

git update-ref "$DEPLOYED_REF" "$target"
say "Deployed $short."
echo "Undo with: scripts/deploy.sh --rollback"
