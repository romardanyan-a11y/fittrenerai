#!/usr/bin/env bash
# Один раз: службы, сайт в nginx, сертификат. На сервере, от setly (нужен sudo):
#   ~/apps/prod/app/deploy/timeweb/install.sh
# Ничего не трогает у Stop it: свой файл nginx, свои службы, своя «коробка» setly.slice.
set -euo pipefail
K="$(cd "$(dirname "$0")" && pwd)"
echo "==> Службы Setly (systemd)"
sudo install -m 644 "$K/systemd/setly.slice" "$K/systemd/setly-api@.service" "$K/systemd/setly-cron.service" \
  "$K/systemd/setly-cron.timer" "$K/systemd/setly-backup.service" "$K/systemd/setly-backup.timer" /etc/systemd/system/
sudo install -d /etc/systemd/system/setly-api@prod.service.d
sudo install -m 644 "$K/systemd/setly-api@prod.service.d/limits.conf" /etc/systemd/system/setly-api@prod.service.d/
# выкладка перезапускает только свои службы — без пароля и без прав на остальное
echo "setly ALL=(root) NOPASSWD: /usr/bin/systemctl restart setly-api@prod, /usr/bin/systemctl restart setly-api@test" | sudo tee /etc/sudoers.d/setly-deploy >/dev/null
sudo chmod 440 /etc/sudoers.d/setly-deploy
sudo systemctl daemon-reload
sudo systemctl enable setly-api@prod setly-api@test setly-backup.timer >/dev/null 2>&1

echo "==> Подкачка 2 ГБ (если её нет): защищает и Setly, и Stop it от нехватки памяти"
if ! swapon --show | grep -q .; then
  sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile >/dev/null && sudo swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
  echo 'vm.swappiness=10' | sudo tee /etc/sysctl.d/99-swap.conf >/dev/null && sudo sysctl -q -p /etc/sysctl.d/99-swap.conf
fi

echo "==> Сертификат для setlyfit.ru (+ www, test)"
sudo install -d /var/www/setly-acme
if [ ! -f /etc/letsencrypt/live/setlyfit.ru/fullchain.pem ]; then
  # временно — только порт 80 для подтверждения домена
  printf 'server { listen 80; server_name setlyfit.ru www.setlyfit.ru test.setlyfit.ru;\n  location /.well-known/acme-challenge/ { root /var/www/setly-acme; }\n  location / { return 404; } }\n' \
    | sudo tee /etc/nginx/sites-available/setly >/dev/null
  sudo ln -sfn /etc/nginx/sites-available/setly /etc/nginx/sites-enabled/setly
  sudo nginx -t -q && sudo systemctl reload nginx
  sudo certbot certonly --webroot -w /var/www/setly-acme -d setlyfit.ru -d www.setlyfit.ru -d test.setlyfit.ru \
    --non-interactive --agree-tos --register-unsafely-without-email --keep-until-expiring
fi
echo "==> Сайт в nginx"
sudo install -m 644 "$K/nginx-setly.conf" /etc/nginx/sites-available/setly
sudo ln -sfn /etc/nginx/sites-available/setly /etc/nginx/sites-enabled/setly
sudo nginx -t && sudo systemctl reload nginx
sudo ln -sfn "$K/status.sh" /usr/local/bin/setly-status
echo "Готово. Сколько что занимает: setly-status"
