#!/usr/bin/env bash
# Копия рабочей базы Setly → ~/backups/setly-ГГГГ-ММ-ДД-ЧЧММ.dump и фото → ~/backups/media-…,
# хранятся 14 дней.
# Каждую ночь (setly-backup.timer); сейчас — просто запустить этот файл.
# Вернуть: pg_restore -h 127.0.0.1 -U setly -d setly --clean --if-exists --no-owner файл.dump
set -euo pipefail
export PGPASSWORD=$(cat "$HOME/config/db.pass")
f="$HOME/backups/setly-$(date +%F-%H%M).dump"
pg_dump -h 127.0.0.1 -U setly -d setly -Fc -f "$f.part" && mv "$f.part" "$f"
echo "копия: $f ($(du -h "$f" | cut -f1))"
find "$HOME/backups" -name 'setly-*.dump' -mtime +14 -delete
# фото и видео людей (storage.ts): копия жёсткими ссылками — файлы не меняются, поэтому
# лишнего места она почти не берёт, а удалённое из приложения остаётся здесь те же 14 дней
M="$HOME/media/prod"
if [ -d "$M" ]; then
  cp -al "$M" "$HOME/backups/media-$(date +%F-%H%M)"
  find "$HOME/backups" -maxdepth 1 -name 'media-*' -type d -mtime +14 -exec rm -rf {} +
fi
