import type { Client } from '@fit/shared';
import { yearsRu } from '@fit/domain';
import { Card } from './ui.js';
import { Icon, type IconName } from './Icon.js';
import { FOCUS, AVOID, TIMES, MOTIVATION } from '../screens/ClientOnboardingScreen.js';
import { TRAIN_FORMAT_INFO } from '../lib/trainFormat.js';

const LEVEL_RU: Record<string, string> = { beginner: 'новичок', intermediate: 'средний уровень', advanced: 'опытный' };
const ENV_RU: Record<string, string> = { home: 'дома', studio: 'в студии', gym: 'в зале' };
const PACE_RU: Record<string, string> = { calm: 'спокойно', moderate: 'умеренно', fast: 'быстрее' };
// как клиент ответил — но от третьего лица: «Да, по фото» тренеру ни о чём не говорит
const FOOD_RU: Record<string, string> = { photo: 'считает калории по фото', basic: 'следит за белком и водой', off: 'не следит' };

/** «Спина и осанка, плечи» — список с одной заглавной, а не «Спина и осанка, Плечи». */
function list(xs: Array<string | undefined>): string {
  const s = xs.filter(Boolean).join(', ').toLowerCase();
  return s ? s[0]!.toUpperCase() + s.slice(1) : '';
}

/** Полных лет по дате рождения «YYYY-MM-DD». */
function ageOf(birth: string | null | undefined): number | null {
  const m = birth?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const now = new Date();
  let age = now.getFullYear() - Number(m[1]);
  if (now.getMonth() + 1 < Number(m[2]) || (now.getMonth() + 1 === Number(m[2]) && now.getDate() < Number(m[3]))) age--;
  return age > 0 && age < 120 ? age : null;
}

/**
 * Анкета клиента глазами тренера: что клиент рассказал о себе при первом входе —
 * что подтянуть, чего не делает, когда удобно, как питается и что его держит.
 * Раньше это видело только приложение (подстраивало программу), а тренер узнавал
 * уже на тренировке — «а я не делаю становую».
 */
/** Клиент сам что-то ответил в анкете (формат занятий отмечает тренер — он не в счёт). */
export function hasAnketaAnswers(client: Client): boolean {
  const { trainFormat: _coach, ...own } = client.anketa ?? {};
  return Object.values(own).some((v) => v != null && (!Array.isArray(v) || v.length > 0));
}

/** «34 года · 180 см · 82,5 кг» — что есть из возраста, роста и веса. */
export function bodyLine(client: Client): string {
  const age = ageOf(client.birthDate);
  return [
    age ? yearsRu(age) : null,
    client.heightCm ? `${client.heightCm} см` : null,
    client.currentWeightKg ? `${String(client.currentWeightKg).replace('.', ',')} кг` : null,
  ].filter(Boolean).join(' · ');
}

export function AnketaCard({ client, onEdit }: { client: Client; onEdit: () => void }) {
  return (
    <Card style={{ marginTop: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
        <div style={{ flex: 1, minWidth: 0, fontWeight: 800, fontSize: 15 }}>Анкета клиента</div>
        <button
          onClick={onEdit}
          aria-label="Изменить данные клиента"
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 5, minHeight: 34, padding: '0 12px', borderRadius: 999, flexShrink: 0,
            border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--text-dim)', fontSize: 12.5, fontWeight: 700,
          }}
        >
          <Icon name="edit" size={13} />
          Изменить
        </button>
      </div>
      <AnketaRows client={client} />
    </Card>
  );
}

/** Ответы анкеты строками «значок · что · ответ» — в карточке и в шторке «Анкета». */
export function AnketaRows({ client }: { client: Client }) {
  const a = client.anketa ?? {};
  const body = bodyLine(client);
  const avoid = AVOID.filter((x) => x.ids.some((id) => a.avoidExerciseIds?.includes(id))).map((x) => x.label);
  const food = a.nutritionMode ? FOOD_RU[a.nutritionMode] : null;
  const rows: Array<{ icon: IconName; label: string; value: string | null | undefined }> = [
    { icon: a.trainFormat ? TRAIN_FORMAT_INFO[a.trainFormat].icon : 'video', label: 'Формат', value: a.trainFormat ? `${TRAIN_FORMAT_INFO[a.trainFormat].label} — ${TRAIN_FORMAT_INFO[a.trainFormat].hint}` : null },
    { icon: 'target', label: 'Цель', value: [client.primaryGoal, client.experienceLevel ? LEVEL_RU[client.experienceLevel] : null, client.environment ? ENV_RU[client.environment] : null].filter(Boolean).join(' · ') },
    { icon: 'user', label: 'О себе', value: body },
    { icon: 'muscle', label: 'Подтянуть', value: list(a.focus?.map((f) => FOCUS.find((x) => x.value === f)?.label ?? f) ?? []) },
    { icon: 'close', label: 'Не делает', value: list(avoid) },
    { icon: 'timer', label: 'Удобно', value: a.trainTime ? TIMES.find((t) => t.value === a.trainTime)?.label : null },
    {
      icon: 'apple', label: 'Питание',
      value: list([[
        food,
        a.pace && a.nutritionMode !== 'off' ? `темп ${PACE_RU[a.pace]}` : null,
        a.diet?.filter((d) => d !== 'Обычное').join(', ') || null,
      ].filter(Boolean).join(' · ')]),
    },
    { icon: 'bolt', label: 'Мотивирует', value: list(a.motivation?.map((m) => MOTIVATION.find((x) => x.value === m)?.label ?? m) ?? []) },
  ];
  const shown = rows.filter((r) => r.value);
  const noAnketa = !hasAnketaAnswers(client);

  return (
    <>
      {noAnketa && (
        <div style={{ fontSize: 12.5, color: 'var(--text-mute)', margin: '0 0 10px', lineHeight: 1.4 }}>
          Клиент ещё не рассказал о себе: что подтянуть, чего не делает, как питается — появится после его первого входа
        </div>
      )}
      {shown.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
          {shown.map((r) => (
            <div key={r.label} style={{ display: 'grid', gridTemplateColumns: '18px 92px minmax(0, 1fr)', gap: 8, alignItems: 'start' }}>
              <span style={{ color: 'var(--text-mute)', display: 'grid', placeItems: 'center', paddingTop: 1 }}><Icon name={r.icon} size={15} /></span>
              <span style={{ fontSize: 13, color: 'var(--text-mute)', lineHeight: 1.35 }}>{r.label}</span>
              <span style={{ fontSize: 13.5, fontWeight: 600, lineHeight: 1.35, overflowWrap: 'anywhere' }}>{r.value}</span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
