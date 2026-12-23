#!/bin/bash
set -eu
# Installed by the administrator as the sole forced command for this user.
if [[ ${SSH_ORIGINAL_COMMAND:-} =~ ^deploy\ ([a-f0-9]{40})$ ]]; then
  exec /usr/bin/sudo -n /usr/local/sbin/castle-release <<< "${BASH_REMATCH[1]}"
fi
echo "Only a Castle release request is accepted." >&2
exit 64
