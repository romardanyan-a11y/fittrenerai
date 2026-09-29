import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { shareToTelegram } from '../../platform/telegram.js';
import { copyLink } from '../../lib/clipboard.js';
import { Panel, Card, Button, Pill, SectionTitle, ListCard, ListRow } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';
import { APP_NAME } from '@fit/shared';

const STEPS = [
  'Отправьте коллеге-тренеру вашу реферальную ссылку.',
  `Он открывает её и заводит свой кабинет ${APP_NAME}.`,
  'Как только он зарегистрируется — вам автоматически начисляется месяц Pro.',
];

const SHARE_TEXT =
  `Веду клиентов в ${APP_NAME} — тренировки, AI-генератор, прогресс клиентов в одном мини-аппе. Заходи по ссылке:`;

export function ReferralPanel() {
  const { close } = useOverlay();
  const toast = useApp((s) => s.toast);
  const { data, isLoading } = useQuery({ queryKey: ['referral'], queryFn: () => api.getReferral() });

  // ?start= (не ?startapp=): приглашённый коллега точно не запускал бота раньше —
  // прямая ссылка на мини-апп в этом случае давала Telegram-ошибку «Произошла ошибка»
  // (тот же баг, что чинили для клиентских инвайтов — см. InvitePanel).
  const link = data?.deeplink ?? data?.miniAppLink ?? '…';
  const referred = data?.referredCount ?? 0;
  const months = data?.monthsEarned ?? 0;

  return (
    <Panel open onClose={close} title="Приведи тренера" subtitle="месяц Pro за каждого коллегу">
      {/* награда-баннер */}
      <Card style={{ background: 'var(--volt-soft)', border: '1px solid var(--volt)', display: 'flex', gap: 12, alignItems: 'center' }}>
        <span style={{ color: 'var(--volt-text)', display: 'grid', placeItems: 'center' }}><Icon name="gift" size={28} /></span>
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 800, fontSize: 15 }}>+1 месяц Pro за каждого тренера</div>
          <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 2 }}>
            Пригласите коллегу — он получит удобный инструмент, вы — бесплатный месяц.
          </div>
        </div>
      </Card>

      {/* статистика */}
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <StatCard value={referred} label={pluralCoach(referred)} />
        <StatCard value={months} label={pluralMonth(months)} accent />
        <div style={{ flex: 1, display: 'grid', placeItems: 'center', border: '1px solid var(--line)', borderRadius: 14, background: 'var(--surface)', padding: '10px 8px' }}>
          {data?.badge ? (
            <>
              <span style={{ color: 'var(--volt-text)', display: 'grid', placeItems: 'center' }}><Icon name="star" size={20} style={{ fill: 'currentColor' }} /></span>
              <div style={{ marginTop: 6 }}>
                <Pill bg="var(--volt)" color="var(--volt-ink)">{data.badge}</Pill>
              </div>
            </>
          ) : (
            <>
              <span style={{ color: 'var(--text-mute)', opacity: 0.5, display: 'grid', placeItems: 'center' }}><Icon name="star" size={20} /></span>
              <div style={{ fontSize: 10, color: 'var(--text-mute)', marginTop: 6, textAlign: 'center' }}>бейдж за 1-го</div>
            </>
          )}
        </div>
      </div>

      {/* ссылка */}
      <SectionTitle icon="link">Ваша реферальная ссылка</SectionTitle>
      <div
        className="mono"
        style={{
          padding: '12px 14px', borderRadius: 12, border: '1px solid var(--line)',
          background: 'var(--surface-2)', fontSize: 12, wordBreak: 'break-all', color: 'var(--text-dim)',
        }}
      >
        {link}
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <Button variant="surface" full disabled={isLoading} onClick={() => copyLink(link, toast)}>
          <Icon name="copy" size={15} />
          Копировать
        </Button>
        <Button full disabled={isLoading} onClick={() => shareToTelegram(link, SHARE_TEXT)}>
          <Icon name="send" size={15} />
          Пригласить
        </Button>
      </div>

      <SectionTitle>Как это работает</SectionTitle>
      {/* Три карточки с тремя акцентными номерами превращались в четвёртое
          зелёное пятно на экране, где уже есть баннер награды и кнопка.
          Нумерованный список — это список; номера нейтральные. */}
      <ListCard>
        {STEPS.map((s, i) => (
          <ListRow key={i} first={i === 0} style={{ alignItems: 'flex-start' }}>
            <span
              className="mono"
              style={{
                width: 26, height: 26, borderRadius: 8, display: 'grid', placeItems: 'center',
                fontWeight: 800, fontSize: 'var(--t-sm)', flexShrink: 0,
                background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text-dim)',
              }}
            >
              {i + 1}
            </span>
            <span style={{ flex: 1, minWidth: 0, fontSize: 'var(--t-sm)', lineHeight: 1.45 }}>{s}</span>
          </ListRow>
        ))}
      </ListCard>

      <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 12, lineHeight: 1.5 }}>
        Месяц Pro продлевает вашу текущую подписку и не понижает тариф. Награда начисляется один раз за каждого нового тренера.
      </div>
    </Panel>
  );
}

function StatCard({ value, label, accent }: { value: number; label: string; accent?: boolean }) {
  return (
    <div style={{ flex: 1, display: 'grid', placeItems: 'center', border: '1px solid var(--line)', borderRadius: 14, background: 'var(--surface)', padding: '10px 8px' }}>
      <div className="display" style={{ fontSize: 24, fontWeight: 800, color: accent ? 'var(--volt-text)' : 'var(--text)' }}>{value}</div>
      <div style={{ fontSize: 10, color: 'var(--text-mute)', marginTop: 2, textAlign: 'center' }}>{label}</div>
    </div>
  );
}

function pluralCoach(n: number): string {
  const mod10 = n % 10, mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return 'тренер';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return 'тренера';
  return 'тренеров';
}
function pluralMonth(n: number): string {
  const mod10 = n % 10, mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return 'месяц Pro';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return 'месяца Pro';
  return 'месяцев Pro';
}
