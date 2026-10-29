#!/usr/bin/env bash
# Включить автовыкладку — один раз, на сервере от setly (нужен sudo):
#   ~/apps/prod/app/deploy/timeweb/autodeploy-install.sh
# Дальше всё, что слито в main, само выкладывается на тестовый и рабочий за 3–10 минут,
# а итог приходит владельцу в Telegram. Выключить: sudo systemctl disable --now setly-autodeploy.timer
set -euo pipefail
K="$(cd "$(dirname "$0")" && pwd)"
sudo install -m 644 "$K/systemd/setly-autodeploy.service" "$K/systemd/setly-autodeploy.timer" /etc/systemd/system/
sudo systemctl daemon-reload
# первый раз — сразу: на рабочем, может быть, уже не последний main
sudo systemctl enable --now setly-autodeploy.timer >/dev/null
sudo systemctl start --no-block setly-autodeploy.service
echo "Готово: автовыкладка включена. Ход — journalctl -fu setly-autodeploy, итог придёт в Telegram."
