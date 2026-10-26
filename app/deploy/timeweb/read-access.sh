#!/usr/bin/env bash
# Доступ на чтение для анализа (26.10.2026, владелец: «чтобы ты тоже имел доступ, чтобы делать
# анализ»). Один раз, на сервере от setly (нужен sudo), ПОСЛЕ выкладки с ключом статистики:
#   ~/apps/prod/app/deploy/timeweb/read-access.sh "ssh-ed25519 AAAA… claude-setly-logs"
# Что делает:
#   1. ставит setly-logs (команды только на чтение) и setly-journal (журнал Setly от root);
#   2. разрешает setly запускать без пароля ТОЛЬКО setly-journal;
#   3. заводит ключ статистики ANALYTICS_READ_KEY в ~/config/prod.read.env и перезапускает сервис;
#   4. добавляет публичный ключ в authorized_keys с command=setly-logs и restrict — этим ключом
#      нельзя ни войти в оболочку, ни пробросить порт, ни запустить что-то ещё.
# Убрать доступ: удалить строку с claude-setly-logs из ~/.ssh/authorized_keys.
set -euo pipefail
K="$(cd "$(dirname "$0")" && pwd)"
PUB="${1:-}"
[[ "$PUB" =~ ^ssh-(ed25519|rsa)\ [A-Za-z0-9+/=]+(\ .*)?$ ]] || { echo "Нужен публичный ключ одной строкой: read-access.sh \"ssh-ed25519 AAAA… имя\""; exit 2; }

echo "==> Команды чтения"
sudo install -m 755 -o root -g root "$K/read-access/setly-logs" "$K/read-access/setly-journal" /usr/local/bin/
echo "setly ALL=(root) NOPASSWD: /usr/local/bin/setly-journal" | sudo tee /etc/sudoers.d/setly-logs >/dev/null
sudo chmod 440 /etc/sudoers.d/setly-logs
sudo visudo -cf /etc/sudoers.d/setly-logs >/dev/null

echo "==> Ключ статистики только на чтение"
F="$HOME/config/prod.read.env"
if ! grep -q '^ANALYTICS_READ_KEY=' "$F" 2>/dev/null; then
  umask 077
  printf 'ANALYTICS_READ_KEY=%s\n' "$(openssl rand -hex 32)" > "$F"
fi
chmod 600 "$F"
sudo install -m 644 "$K/systemd/setly-api@prod.service.d/read-key.conf" /etc/systemd/system/setly-api@prod.service.d/
sudo systemctl daemon-reload
sudo systemctl restart setly-api@prod

echo "==> Ключ ssh (только setly-logs)"
install -d -m 700 "$HOME/.ssh"
touch "$HOME/.ssh/authorized_keys"; chmod 600 "$HOME/.ssh/authorized_keys"
KEY_BODY="$(echo "$PUB" | awk '{print $2}')"
if ! grep -qF "$KEY_BODY" "$HOME/.ssh/authorized_keys"; then
  printf 'restrict,command="/usr/local/bin/setly-logs" %s\n' "$PUB" >> "$HOME/.ssh/authorized_keys"
fi
echo "Готово. Проверка: ssh с этим ключом и командой status покажет setly-status."
