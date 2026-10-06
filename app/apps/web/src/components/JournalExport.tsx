import { useState } from 'react';
import { api } from '../api/index.js';
import { useApp } from '../store/app.js';
import { haptics, isTelegram } from '../platform/telegram.js';
import { errorText } from '../lib/errors.js';
import { Icon } from './Icon.js';

/**
 * «Журнал таблицей» — по «Роме» владельца (06.10.2026: «можно сохранить журнал в виде таблицы
 * красивой»). Файл Excel с листами «Журнал», «Тренировки», «Лучшее». Из мини-приложения
 * Telegram скачать файл нельзя — его присылает бот, и он остаётся в чате; на сайте — скачать.
 */
export function JournalExport({ clientId, standalone = false }: {
  clientId: string;
  /** на фоне страницы, а не внутри белой карточки: сама белая карточка с тенью */
  standalone?: boolean;
}) {
  const toast = useApp((s) => s.toast);
  const [busy, setBusy] = useState(false);
  const inTelegram = isTelegram();

  async function download() {
    const { blob, fileName } = await api.downloadJournal(clientId);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  async function run() {
    if (busy) return;
    haptics.impact('light');
    setBusy(true);
    try {
      if (inTelegram) {
        await api.sendJournal(clientId);
        haptics.success();
        toast('Файл в чате с ботом — открывается в Excel и Google Таблицах');
      } else {
        await download();
      }
    } catch (e) {
      const code = e instanceof Error ? e.message : '';
      if (code === 'EMPTY') toast('Журнал пока пустой — появится после первой тренировки');
      else if (code === 'TG_FAILED') toast('Не получилось прислать файл. Попробуй ещё раз');
      else if (code === 'NO_TELEGRAM') {
        // вошёл без Telegram — тогда просто скачать
        try { await download(); } catch (err) { toast(errorText(err)); }
      } else toast(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <button type="button" className={standalone ? 'journal-export standalone' : 'journal-export'} onClick={() => void run()} disabled={busy} data-ripple>
      <span className="journal-export-icon" aria-hidden><Icon name="doc" size={18} /></span>
      <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
        <b>{busy ? (inTelegram ? 'Готовлю файл…' : 'Скачиваю…') : 'Журнал таблицей Excel'}</b>
        <small>{inTelegram ? 'пришлю файлом в чат с ботом' : 'скачать файл'} · каждый подход, итоги и рекорды</small>
      </span>
      <Icon name={inTelegram ? 'send' : 'down'} size={18} color="var(--text-mute)" />
    </button>
  );
}
