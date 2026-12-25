#!/bin/sh
# Steps of /vuong-teamdocs:setup. setup.sh url|check|key <link>  |  setup.sh clone <link> <parent folder>
die() { echo "LỖI: $*"; exit 1; }
cmd=$1 link=$2 root=$3

# -> $url (SSH form), $host, $name
case $link in
  https://*|http://*)
    x=${link#*://}; x=${x%%/-/*}; x=${x%%[?#]*}
    while [ "${x%/}" != "$x" ]; do x=${x%/}; done
    host=${x%%/*}; host=${host#*@}; path=${x#*/}
    [ "$path" != "$x" ] || die "link không có tên kho"
    path=${path%.git}.git; url=git@$host:$path ;;
  git@*:*) url=$link; host=${link#git@}; host=${host%%:*}; path=${link#*:} ;;
  /*|[A-Za-z]:/*) url=$link; host=local; path=${link##*/} ;;
  *) die "link kho không đúng dạng https://… hoặc git@…" ;;
esac
case $host in ''|-*|*[!A-Za-z0-9.-]*) die "tên máy chủ trong link không hợp lệ";; esac
if [ "$host" != local ]; then
  case $path in ''|-*|/*|*..*|*[!A-Za-z0-9._/~-]*) die "đường dẫn kho trong link không hợp lệ";; esac
fi
name=${path##*/}; name=${name%.git}
case $name in ''|.*|-*) die "tên kho không hợp lệ";; esac

SSH="ssh -o BatchMode=yes -o ConnectTimeout=10 -o StrictHostKeyChecking=accept-new"

case $cmd in
url) echo "$url $host $name" ;;

check)
  command -v git >/dev/null 2>&1 || die "máy chưa có Git"
  if out=$(GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND=$SSH git ls-remote -- "$url" HEAD 2>&1); then
    echo "Quyền vào kho: có"
  else
    echo "Quyền vào kho: CHƯA. Máy chủ trả lời:"; echo "$out" | tail -n 4
  fi
  echo "Tên ghi vào commit: $(git config --global user.name || echo CHƯA CÓ) / $(git config --global user.email || echo CHƯA CÓ)" ;;

key)
  [ "$host" != local ] || die "kho trên máy, không cần khóa"
  d=$HOME/.ssh k=$HOME/.ssh/teamdocs_$host c=$HOME/.ssh/config
  mkdir -p "$d" && chmod 700 "$d"
  hre=$(printf '%s' "$host" | sed 's/\./\\./g')
  if ! grep -qF "teamdocs_$host" "$c" 2>/dev/null &&
     grep -qiE "^[[:space:]]*Host[[:space:]]([^#]*[[:space:]])?$hre([[:space:]]|\$)" "$c" 2>/dev/null; then
    die "$c đã có mục riêng cho $host, không sửa mục đó. Kiểm khóa ghi trong mục ấy đã thêm vào tài khoản git chưa"
  fi
  [ -f "$k" ] || ssh-keygen -q -t ed25519 -N "" -C teamdocs -f "$k" || die "không tạo được khóa"
  [ -f "$k.pub" ] || ssh-keygen -y -f "$k" > "$k.pub"
  if ! grep -qF "teamdocs_$host" "$c" 2>/dev/null; then
    [ -s "$c" ] && [ -n "$(tail -c 1 "$c")" ] && echo >> "$c"
    printf '\n# vuong-teamdocs\nHost %s\n  IdentityFile ~/.ssh/teamdocs_%s\n  IdentitiesOnly yes\n' "$host" "$host" >> "$c"
    chmod 600 "$c"
  fi
  echo "Khóa công khai (dán nguyên dòng):"; cat "$k.pub"
  case $host in github.com) page=https://github.com/settings/ssh/new;; *) page=https://$host/-/user_settings/ssh_keys;; esac
  echo "Trang thêm khóa: $page"
  [ -n "$TEAMDOCS_NO_OPEN" ] && exit 0
  for t in clip.exe pbcopy wl-copy "xclip -selection clipboard"; do
    command -v "${t%% *}" >/dev/null 2>&1 && $t < "$k.pub" >/dev/null 2>&1 && { echo "Đã chép khóa vào clipboard."; break; }
  done
  case $(uname -s) in
    MINGW*|MSYS*) start "" "$page" ;;
    Darwin) open "$page" ;;
    *) xdg-open "$page" ;;
  esac >/dev/null 2>&1 & ;;

clone)
  [ -n "$root" ] || die "thiếu thư mục cha"
  command -v cygpath >/dev/null 2>&1 && root=$(cygpath -u "$root")
  mkdir -p "$root" || die "không tạo được $root"
  if [ -e "$root/.teamdocs" ] && [ "$(cat "$root/.teamdocs")" != "docs=$name" ]; then
    die "$root/.teamdocs đang trỏ tới kho khác, không sửa"
  fi
  d=$root/$name
  if [ -e "$d" ]; then
    have=$(git -C "$d" config --local --get remote.origin.url 2>/dev/null)
    [ "${have%.git}" = "${url%.git}" ] || die "$d đã có và không phải kho này, không ghi đè"
    echo "Kho đã có: $d"
  else
    GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND=$SSH git clone -q -c core.longpaths=true -- "$url" "$d" || die "không tải được kho"
    echo "Đã tải kho: $d"
  fi
  echo "docs=$name" > "$root/.teamdocs"
  if [ -e "$root/.claude/settings.json" ]; then
    grep -q '"vuong-plugins"' "$root/.claude/settings.json" ||
      echo "Giữ nguyên $root/.claude/settings.json. Bật tự cập nhật plugin bằng tay: /plugin, tab Marketplaces, vuong-plugins."
  else
    mkdir -p "$root/.claude"
    cat > "$root/.claude/settings.json" <<'J'
{
  "extraKnownMarketplaces": {
    "vuong-plugins": {
      "source": { "source": "github", "repo": "vuongwork/vuong-plugins" },
      "autoUpdate": true
    }
  }
}
J
    echo "Đã bật tự cập nhật plugin trong $root/.claude/settings.json"
  fi ;;
*) die "dùng: setup.sh url|check|key <link>, setup.sh clone <link> <thư mục cha>" ;;
esac
