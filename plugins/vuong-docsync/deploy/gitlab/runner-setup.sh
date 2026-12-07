#!/usr/bin/env bash
# Runner skeleton for docsync on this machine (Linux, shell executor). Run with sudo; safe to run again.
#
#   sudo bash runner-setup.sh key                                  1. folders + SSH key of the runner (prints the public key)
#   sudo bash runner-setup.sh register <gitlab url> <runner token> 2. register the runner (token: mirror project >
#                                                                     Settings > CI/CD > Runners > New project runner, tag docsync)
#   sudo bash runner-setup.sh mirror <git url of the mirror repo>  3. clone the mirror with that key (add the key to the
#                                                                     mirror repo first: Deploy keys, write access)
#   sudo bash runner-setup.sh status                               what is in place
#
# After IT gives the app (client ID, tenant ID): sudo -iu gitlab-runner, then
#   DOCSYNC_CONFIG=/srv/docsync/docsync.json DOCSYNC_HOME=/srv/docsync/home /srv/docsync/venv/bin/docs init \
#     --client-id <ID> --tenant <tenant ID> --folder "<SharePoint folder link>"
# and create the pipeline schedule (SETUP.md §6).
set -euo pipefail

ROOT=/srv/docsync
RUNNER_USER=gitlab-runner
KEY_NAME=docsync_mirror

[ "$(id -u)" = 0 ] || { echo "run with sudo"; exit 1; }
id "$RUNNER_USER" >/dev/null 2>&1 || { echo "user $RUNNER_USER missing: install gitlab-runner first"; exit 1; }
HOME_DIR=$(getent passwd "$RUNNER_USER" | cut -d: -f6)
KEY="$HOME_DIR/.ssh/$KEY_NAME"
as_runner() { sudo -u "$RUNNER_USER" -H "$@"; }

case "${1:-status}" in
  key)
    mkdir -p "$ROOT/home"
    chown -R "$RUNNER_USER": "$ROOT"
    chmod 700 "$ROOT/home"
    as_runner mkdir -p "$HOME_DIR/.ssh"
    chmod 700 "$HOME_DIR/.ssh"
    [ -f "$KEY" ] || as_runner ssh-keygen -q -t ed25519 -N "" -C "docsync runner $(hostname)" -f "$KEY"
    echo "Public key: add it to the mirror repo (Settings > Repository > Deploy keys, Grant write permissions):"
    cat "$KEY.pub"
    ;;
  register)
    url=${2:?gitlab url}; token=${3:?runner token}
    gitlab-runner register --non-interactive --url "$url" --token "$token" --executor shell \
      --description "docsync $(hostname)"
    systemctl enable --now gitlab-runner 2>/dev/null || gitlab-runner start || true
    gitlab-runner list 2>&1 | tail -n +1
    ;;
  mirror)
    url=${2:?git url of the mirror}
    host=$(sed -E 's#^(ssh://)?([^@]+@)?([^:/]+).*#\3#' <<<"$url")
    as_runner bash -c "ssh-keyscan -H '$host' >> '$HOME_DIR/.ssh/known_hosts' 2>/dev/null"
    ssh_cmd="ssh -i $KEY -o IdentitiesOnly=yes"
    if ! as_runner env GIT_SSH_COMMAND="$ssh_cmd" git ls-remote -q "$url" >/dev/null 2>&1; then
      echo "✗ the runner key cannot read $url"
      echo "  key      : $KEY.pub"
      echo "  fingerprint: $(ssh-keygen -lf "$KEY.pub" | awk '{print $2}')"
      echo "  → mirror repo > Settings > Repository > Deploy keys: this exact key must be listed AND enabled"
      echo "    for this project (a key added to another project, or a different key, gives 'Permission denied')."
      echo "    Then run again: sudo bash $0 mirror $url"
      exit 1
    fi
    if [ -d "$ROOT/mirror/.git" ]; then
      echo "$ROOT/mirror exists: kept"
    else
      as_runner env GIT_SSH_COMMAND="$ssh_cmd" git clone -q "$url" "$ROOT/mirror"
    fi
    as_runner git -C "$ROOT/mirror" config core.sshCommand "$ssh_cmd"
    as_runner git -C "$ROOT/mirror" config core.quotepath false
    as_runner git -C "$ROOT/mirror" log --oneline -1
    ;;
  status)
    echo "runner user : $RUNNER_USER ($HOME_DIR)"
    echo "folders     : $(ls -d "$ROOT" "$ROOT/home" 2>/dev/null | tr '\n' ' ')"
    echo "ssh key     : $([ -f "$KEY" ] && echo "$KEY" || echo missing)"
    echo "mirror      : $([ -d "$ROOT/mirror/.git" ] && as_runner git -C "$ROOT/mirror" log --oneline -1 || echo missing)"
    echo "docsync.json: $([ -f "$ROOT/docsync.json" ] && echo present || echo 'missing (after IT: docs init)')"
    echo "venv        : $([ -x "$ROOT/venv/bin/docs" ] && echo present || echo 'missing (the first job creates it)')"
    gitlab-runner list 2>&1 | tail -n +1
    ;;
  *) sed -n 2,16p "$0"; exit 1 ;;
esac
