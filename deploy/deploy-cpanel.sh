#!/usr/bin/env bash
# Publiserer site/ til fjell.teinum.no med SSH og rsync.
# Bygget på deploy-cpanel.sh fra advent.teinum.no. Kjøres av GitHub Actions med CPANEL_* fra secrets.
set -Eeuo pipefail
fail() { printf 'Deployment error: %s\n' "$*" >&2; exit 1; }
mode=${1:---dry-run}
[[ $# -le 1 && ( "$mode" == --dry-run || "$mode" == --deploy ) ]] || fail 'Usage: deploy-cpanel.sh [--dry-run|--deploy]'
script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
site_dir=$script_dir/../site
for name in CPANEL_HOST CPANEL_USERNAME CPANEL_DEPLOY_PATH CPANEL_SSH_KEY CPANEL_SSH_KNOWN_HOSTS; do
  [[ -n "${!name:-}" ]] || fail "Set $name in GitHub Actions secrets."
done
host=$CPANEL_HOST
user=$CPANEL_USERNAME
port=${CPANEL_PORT:-22}
destination=$CPANEL_DEPLOY_PATH
[[ "$host" =~ ^[A-Za-z0-9][A-Za-z0-9.-]*$ ]] || fail 'CPANEL_HOST must be a plain hostname.'
[[ "$user" =~ ^[A-Za-z0-9_][A-Za-z0-9_-]*$ ]] || fail 'CPANEL_USERNAME must be an SSH account username.'
[[ "$port" =~ ^[0-9]{1,5}$ ]] || fail 'Invalid SSH port.'
while [[ "$destination" == */ ]]; do destination=${destination%/}; done
[[ "$destination" =~ ^/([A-Za-z0-9_-][A-Za-z0-9._-]*/)+fjell\.teinum\.no$ ]] || fail 'Use the absolute document root ending in /fjell.teinum.no.'
for f in index.html app.js style.css .htaccess; do [[ -s "$site_dir/$f" ]] || fail "site/$f is missing. Run tools/build.py."; done
for page in "$site_dir"/*/index.html; do
  d=${page%/index.html}
  for f in terrain.png mask.png thumb.jpg summer.webp winter.webp; do [[ -s "$d/$f" ]] || fail "${d##*/}/$f is missing."; done
done

umask 077
ssh_dir=$(mktemp -d "${TMPDIR:-/tmp}/fjell-deploy.XXXXXXXX")
agent_started=false
cleanup() {
  if [[ "$agent_started" == true ]]; then ssh-agent -k >/dev/null 2>&1 || true; fi
  rm -rf -- "$ssh_dir"
}
trap cleanup EXIT
printf '%s\n' "$CPANEL_SSH_KEY" | tr -d '\r' > "$ssh_dir/id"
printf '%s\n' "$CPANEL_SSH_KNOWN_HOSTS" | tr -d '\r' > "$ssh_dir/known_hosts"
lookup=$host
if ((10#$port != 22)); then lookup="[$host]:$port"; fi
ssh-keygen -F "$lookup" -f "$ssh_dir/known_hosts" >/dev/null || fail 'No host key entry for the configured SSH host and port.'
cat > "$ssh_dir/askpass" <<'ASKPASS'
#!/usr/bin/env bash
marker="${0%/*}/asked"
[[ ! -e "$marker" ]] || exit 1
: > "$marker"
printf '%s\n' "${CPANEL_PASSWORD:-}"
ASKPASS
chmod 700 "$ssh_dir/askpass"
eval "$(ssh-agent -a "$ssh_dir/agent.sock" -s)" >/dev/null || fail 'Unable to start SSH agent.'
agent_started=true
export CPANEL_PASSWORD=${CPANEL_PASSWORD:-}
SSH_ASKPASS="$ssh_dir/askpass" SSH_ASKPASS_REQUIRE=force DISPLAY=fjell:0 \
  ssh-add "$ssh_dir/id" </dev/null >/dev/null 2>&1 || fail 'Unable to load the SSH key. Check key format and passphrase.'
unset CPANEL_SSH_KEY CPANEL_PASSWORD
cat > "$ssh_dir/config" <<CONFIG
Host fjell-deploy
  HostName $host
  User $user
  Port $port
  UserKnownHostsFile "$ssh_dir/known_hosts"
  GlobalKnownHostsFile /dev/null
  StrictHostKeyChecking yes
  BatchMode yes
  ConnectTimeout 20
CONFIG

# Domenet må være opprettet i cPanel på forhånd. Lag aldri en dokumentrot herfra.
resolved=$(ssh -n -F "$ssh_dir/config" fjell-deploy \
  "command -v rsync >/dev/null && test -d '$destination' && test ! -L '$destination' && test -w '$destination' &&
   (cd -- '$destination' && pwd -P)") || fail 'The document root must exist, be writable and support rsync.'
[[ "$resolved" == "$destination" ]] || fail 'The canonical document root differs from the configured destination.'

options=(-rtz --chmod=Du=rwx,Dgo=rx,Fu=rw,Fgo=r --no-perms --no-owner --no-group --itemize-changes -e "ssh -F $ssh_dir/config")
[[ "$mode" == --deploy ]] || options+=(--dry-run)
# Teksturer, bilder, skript og stil først: sidene lenker til dem med ?v=<sjekksum>, så de må være på plass
# før HTML-en som peker på dem. Ingenting slettes ennå.
rsync "${options[@]}" --exclude='*.html' --exclude='.htaccess' -- "$site_dir/" "fjell-deploy:$destination/"
# Så sidene og .htaccess, og rydding av fjell som er tatt ut. cgi-bin og .well-known er serverens egne.
rsync "${options[@]}" --delete --filter='P /cgi-bin/' --filter='P /.well-known/' -- "$site_dir/" "fjell-deploy:$destination/"
[[ "$mode" == --deploy ]] && printf 'Published to https://fjell.teinum.no/\n' || printf 'Dry run complete; nothing published.\n'
