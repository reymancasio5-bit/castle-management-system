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

  printf 'This makes one small billable OpenAI test request with no Castle records.\n'
  printf 'Only a successful test will replace the secret and recreate Castle web. Press Ctrl+C to cancel.\n'
  unset castle_key
  IFS= read -r -s -p 'Paste your OpenAI project key here (hidden), then press Enter: ' castle_key
  printf '\n'
  [[ $castle_key =~ ^sk-[A-Za-z0-9_-]{20,}$ ]] || fail 'Invalid key format. No key was changed.'
  printf '%s' "$castle_key" > "$tmp"
  unset castle_key
  # Pass the candidate by stdin only. Do not expose it in argv, the environment or output.
  docker exec -i castle-web-1 node -e '
    const key = require("node:fs").readFileSync(0, "utf8");
    fetch("https://api.openai.com/v1/responses", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(25000),
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "gpt-5.4-mini", store: false, input: "Reply only OK",
        max_output_tokens: 64, reasoning: { effort: "none" }, text: { verbosity: "low" } })
    }).then(async response => {
      const data = await response.json().catch(() => null);
      if (response.ok && data?.status === "completed" && data.output?.some(item =>
        item.role === "assistant" && item.content?.some(part => part.type === "output_text" && part.text?.trim()))) {
        console.log("OpenAI test passed. Installing the verified key.");
        return;
      }
      const code = data?.error?.code;
      const known = ["invalid_api_key", "insufficient_permissions", "model_not_found",
        "insufficient_quota", "credit_balance_exhausted", "project_spend_limit_exceeded",
        "organization_spend_limit_exceeded", "api_key_spend_limit_exceeded", "rate_limit_exceeded"];
      console.error("OpenAI test failed. HTTP", response.status, known.includes(code) ? code : "");
      process.exitCode = 1;
    }).catch(() => { console.error("OpenAI connection failed or timed out."); process.exitCode = 1; });
  ' < "$tmp" || fail 'No key was changed. Castle web has not been restarted.'
  chown "$uid":root "$tmp"
  chmod 0400 "$tmp"
  mv -fT -- "$tmp" "$file"
  added=false
  docker compose up -d --no-deps --no-build --pull never --force-recreate --wait --wait-timeout 100 web
  docker exec castle-web-1 node -e 'const fs=require("node:fs");const p="/run/secrets/openai_api_key";if(!fs.readFileSync(p,"utf8").trim())process.exit(1)'
  printf 'Castle web can read the secret. Test the AI Assistant after deploying the AI update.\n'
)
