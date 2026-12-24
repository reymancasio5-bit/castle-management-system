#!/usr/bin/env bash
# Run as root in the Castle VPS terminal. This block can also be pasted as a whole.
(
  set +x
  set -euo pipefail
  umask 077
  fail() { printf '%s\n' "$1" >&2; exit 1; }
  [[ $EUID == 0 && -t 0 ]] || fail 'Use an interactive root Bash terminal on the Castle VPS.'
  cd /docker/castle
  [[ -f docker-compose.yml && -d /var/lib/castle-release ]] || fail 'Castle release configuration was not found.'
  exec 9>>/var/lib/castle-release/deploy.lock
  flock -n 9 || fail 'A deployment is in progress. Try again after it finishes.'
  uid=$(docker exec castle-web-1 id -u)
  [[ $uid =~ ^[1-9][0-9]*$ ]] || fail 'Expected the Castle web container to run as a nonroot user.'
  folder=/etc/castle-secrets
  file=$folder/openai_api_key
  [[ ! -L $folder && ! -L $file ]] || fail 'Refusing to follow a link in the secret path.'
  install -d -m 0700 -o root -g root "$folder"

  # Preserve the production Compose file used by the release service. Never replace a custom override.
  override=docker-compose.override.yml
  config='services:
  web:
    secrets:
      - openai_api_key
secrets:
  openai_api_key:
    file: /etc/castle-secrets/openai_api_key'
  for candidate in compose.override.yaml compose.override.yml docker-compose.override.yaml "$override"; do
    if [[ -e $candidate || -L $candidate ]]; then
      [[ $candidate == "$override" && ! -L $candidate && $(<"$candidate") == "$config" ]] ||
        fail 'An existing Compose override needs manual integration. See deploy/hostinger/README.md.'
    fi
  done
  tmp=$(mktemp "$folder/.openai.XXXXXXXX")
  added=false
  cleanup() {
    if [[ -f $tmp ]]; then rm -f -- "$tmp"; fi
    if [[ $added == true ]]; then rm -f -- "$override"; fi
  }
  trap cleanup EXIT
  if [[ ! -e $override ]]; then
    (set -C; printf '%s\n' "$config" > "$override")
    added=true
  fi
  # Never display the merged configuration, which may include other credentials.
  docker compose config --format json 2>/dev/null | python3 -c '
import json, sys
c = json.load(sys.stdin)
name = "openai_api_key"
users = [n for n,s in c["services"].items()
         if any(x["source"] == name for x in s.get("secrets", []))]
if users != ["web"] or c["secrets"][name]["file"] != "/etc/castle-secrets/openai_api_key":
    sys.exit("The required web secret was not configured.")
' || fail 'Could not verify the Compose secret. No key was changed.'

  printf 'This updates the web secret and recreates only Castle web. Press Ctrl+C to cancel.\n'
  unset castle_key
  IFS= read -r -s -p 'Paste your OpenAI project key here (hidden), then press Enter: ' castle_key
  printf '\n'
  [[ $castle_key =~ ^sk-[A-Za-z0-9_-]{20,}$ ]] || fail 'Invalid key format. No key was changed.'
  printf '%s' "$castle_key" > "$tmp"
  unset castle_key
  chown "$uid":root "$tmp"
  chmod 0400 "$tmp"
  mv -fT -- "$tmp" "$file"
  added=false
  docker compose up -d --no-deps --no-build --pull never --force-recreate --wait --wait-timeout 100 web
  docker exec castle-web-1 node -e 'const fs=require("node:fs");const p="/run/secrets/openai_api_key";if(!fs.readFileSync(p,"utf8").trim())process.exit(1)'
  printf 'Castle web can read the secret. Test the AI Assistant after deploying the AI update.\n'
)
