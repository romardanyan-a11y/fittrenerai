import { useApp, type Accent, type ThemePref } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { haptics } from '../../platform/telegram.js';
import { Panel, Card, Button, Pill, Ring, SectionTitle, Switch } from '../../components/ui.js';
import { useSoundEnabled, setSoundEnabled } from '../../lib/sound.js';
import { Icon, type IconName } from '../../components/Icon.js';

/**
 * «Оформление»: тема (тёмная / светлая / как в Telegram) и цвет акцента.
 *
 * Раньше была одна кнопка «сменить тему» — два варианта на всех. Здесь выбор
 * сразу применяется ко всему приложению, а образец внизу показывает, как будут
 * выглядеть главная кнопка, чип и кольцо готовности.
 */

const MODES: Array<{ value: ThemePref; label: string; icon: IconName; bg: string; card: string }> = [
  { value: 'dark', label: 'Тёмная', icon: 'moon', bg: '#121518', card: '#252a30' },
  { value: 'light', label: 'Светлая', icon: 'sun', bg: '#f0f1ee', card: '#ffffff' },
  { value: 'auto', label: 'Как в Telegram', icon: 'bolt', bg: 'linear-gradient(135deg, #121518 50%, #f0f1ee 50%)', card: 'transparent' },
];

/** Образцы — цвет кнопки акцента в тёмной и светлой теме (как в theme/tokens.css). */
const ACCENT_INFO: Array<{ value: Accent; label: string; hint: string; dark: string; light: string }> = [
  { value: 'graphite', label: 'Графит', hint: 'спокойный, по умолчанию', dark: '#eff1ed', light: '#121416' },
  { value: 'volt', label: 'Вольт', hint: 'яркий салатовый', dark: '#ccff33', light: '#a8d20a' },
  { value: 'sky', label: 'Небо', hint: 'спокойный голубой', dark: '#5cc2ff', light: '#1577c9' },
  { value: 'iris', label: 'Ирис', hint: 'мягкий фиолетовый', dark: '#b09bff', light: '#6a4cf5' },
];

export function AppearancePanel() {
  const { close } = useOverlay();
  const theme = useApp((s) => s.theme);
  const pref = useApp((s) => s.themePref);
  const accent = useApp((s) => s.accent);
  const setTheme = useApp((s) => s.setTheme);
  const setAccent = useApp((s) => s.setAccent);

  return (
    <Panel open onClose={close} title="Оформление" subtitle="меняется сразу во всём приложении">
      <SectionTitle>Тема</SectionTitle>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
        {MODES.map((m) => {
          const on = pref === m.value;
          return (
            <button
              key={m.value}
              onClick={() => { haptics.selection(); setTheme(m.value); }}
              aria-pressed={on}
              style={{
                padding: 8, borderRadius: 'var(--r-lg)', textAlign: 'center', color: 'var(--text)',
                background: 'var(--surface)', border: `1.5px solid ${on ? 'var(--text)' : 'var(--line)'}`,
              }}
            >
              <span style={{ display: 'block', height: 54, borderRadius: 10, background: m.bg, border: '1px solid var(--line)', position: 'relative', overflow: 'hidden' }}>
                {m.card !== 'transparent' && (
                  <span style={{ position: 'absolute', left: 8, right: 8, top: 10, height: 18, borderRadius: 6, background: m.card }} />
                )}
                <span style={{ position: 'absolute', left: 8, width: 26, bottom: 8, height: 8, borderRadius: 4, background: 'var(--volt)' }} />
              </span>
              <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5, marginTop: 8, fontSize: 'var(--t-sm)', fontWeight: 700 }}>
                <Icon name={m.icon} size={13} />
                {m.label}
              </span>
            </button>
          );
        })}
      </div>

      <SectionTitle>Цвет акцента</SectionTitle>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
        {ACCENT_INFO.map((a) => {
          const on = accent === a.value;
          const swatch = theme === 'dark' ? a.dark : a.light;
          return (
            <button
              key={a.value}
              onClick={() => { haptics.selection(); setAccent(a.value); }}
              aria-pressed={on}
              style={{
                display: 'flex', alignItems: 'center', gap: 10, padding: 10, borderRadius: 'var(--r-lg)', textAlign: 'left',
                color: 'var(--text)', background: 'var(--surface)', border: `1.5px solid ${on ? 'var(--text)' : 'var(--line)'}`,
              }}
            >
              <span style={{ width: 34, height: 34, borderRadius: 11, flexShrink: 0, background: swatch, border: '1px solid var(--line)', display: 'grid', placeItems: 'center' }}>
                {on && <Icon name="check" size={16} strokeWidth={2.6} style={{ color: 'var(--volt-ink)' }} />}
              </span>
              <span style={{ minWidth: 0 }}>
                <span style={{ display: 'block', fontWeight: 700, fontSize: 'var(--t-md)' }}>{a.label}</span>
                <span style={{ display: 'block', fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 1 }}>{a.hint}</span>
              </span>
            </button>
          );
        })}
      </div>

      <SectionTitle>Как это выглядит</SectionTitle>
      <Card>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <Ring value={73} size={64} stroke={7}>
            <span className="mono" style={{ fontWeight: 800, fontSize: 16 }}>73</span>
          </Ring>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>Верх тела · сегодня</div>
            <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
              <Pill color="var(--volt-text)" bg="var(--volt-soft)">6 упр.</Pill>
              <Pill>~55 мин</Pill>
            </div>
          </div>
        </div>
        <Button full style={{ marginTop: 14 }} onClick={() => { haptics.impact('light'); }}>
          <Icon name="play" size={15} strokeWidth={2.4} />
          Начать тренировку
        </Button>
      </Card>
      <SectionTitle>Звуки</SectionTitle>
      <SoundRow />

      {/* версия сборки — для поддержки («какая у тебя версия?»); из «Я» убрана */}
      <div className="mono" style={{ textAlign: 'center', fontSize: 11, color: 'var(--text-mute)', marginTop: 20 }}>
        версия {__BUILD__}
      </div>
    </Panel>
  );
}

/** Звуки в тренировке: щелчок подхода, перезвон «лучше прошлого», фанфара рекорда. */
function SoundRow() {
  const on = useSoundEnabled();
  return (
    <Card style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>Звуки в тренировке</div>
        <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 2, lineHeight: 1.4 }}>
          подход засчитан, лучше прошлого раза, новый рекорд, тренировка завершена
        </div>
      </div>
      <Switch stretch on={on} onChange={setSoundEnabled} label="Звуки в тренировке" />
    </Card>
  );
}
