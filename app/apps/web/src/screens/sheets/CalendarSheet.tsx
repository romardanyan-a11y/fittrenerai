import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { copyText } from '../../lib/clipboard.js';
import { Sheet, Button, Skeleton } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';

/**
 * Подписка на расписание в календаре телефона. Тренеры живут в календаре:
 * там личные дела, туда же должны попадать тренировки — без ручного переноса.
 * Календарь сам перечитывает ссылку, поэтому новые записи и переносы доезжают
 * без действий тренера.
 */
export function CalendarSheet() {
  const { close } = useOverlay();
  const toast = useApp((s) => s.toast);
  const { data, isLoading, isError } = useQuery({ queryKey: ['calendar-link'], queryFn: () => api.getCalendarLink(), staleTime: Infinity });

  return (
    <Sheet open onClose={close} title="Расписание в календаре">
      <p style={{ margin: '0 0 12px', fontSize: 'var(--t-md)', color: 'var(--text-dim)', lineHeight: 1.5 }}>
        Все записи будут сами появляться в календаре телефона — с отметками ✅ «придёт» и 🔁 «просит перенести».
      </p>

      {isLoading && <Skeleton height={46} radius={12} />}
      {isError && <div style={{ fontSize: 'var(--t-sm)', color: 'var(--fatigued)' }}>Не удалось получить ссылку — попробуйте позже.</div>}
      {data && (
        <>
          <div
            className="mono"
            style={{
              padding: '10px 12px', borderRadius: 12, background: 'var(--surface-2)', border: '1px solid var(--line)',
              fontSize: 'var(--t-xs)', color: 'var(--text-dim)', wordBreak: 'break-all', lineHeight: 1.4,
            }}
          >
            {data.url}
          </div>
          <Button full style={{ marginTop: 10 }} onClick={() => copyText(data.url, toast, 'Ссылка')}>
            <Icon name="copy" size={16} /> Скопировать ссылку
          </Button>
        </>
      )}

      <ol style={{ margin: '16px 0 0', paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 10, fontSize: 'var(--t-sm)', lineHeight: 1.5, color: 'var(--text-dim)' }}>
        <li>
          <b style={{ color: 'var(--text)' }}>iPhone:</b> Настройки → Календарь → Учётные записи → Новая учётная запись →
          Другое → «Подписной календарь» → вставьте ссылку.
        </li>
        <li>
          <b style={{ color: 'var(--text)' }}>Google Календарь:</b> на компьютере calendar.google.com → «Другие календари» →
          «+» → «Добавить по URL» → вставьте ссылку. На телефоне календарь появится сам.
        </li>
      </ol>
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginTop: 14, fontSize: 'var(--t-xs)', color: 'var(--text-mute)', lineHeight: 1.45 }}>
        <Icon name="warning" size={14} style={{ flexShrink: 0, marginTop: 1 }} />
        Ссылка личная: по ней видно ваше расписание. Не пересылайте её. Календарь обновляет подписку раз в несколько часов.
      </div>
    </Sheet>
  );
}
