import { useApp, type ThemePref } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { haptics } from '../../platform/telegram.js';
import { Panel, Card, SectionTitle, Switch } from '../../components/ui.js';
import { useSoundEnabled, setSoundEnabled } from '../../lib/sound.js';
import { Icon, type IconName } from '../../components/Icon.js';

/**
 * «Оформление»: тема (светлая / тёмная / как в Telegram) и звуки в тренировке.
 *
 * Выбор сразу применяется ко всему приложению, плитка показывает фон и карточку темы.
 * Цвета акцента здесь больше нет: у «Мела и грифа» один акцент — красный блина, и четыре
 * плитки «Графит / Вольт / Небо / Ирис» ничего не меняли, только путали. Ушёл и образец
 * с кнопкой «Начать тренировку», которая ничего не начинала (разбор Impeccable 05.10).
 */

// «Как в Telegram» — первой: она по умолчанию (решение владельца 05.10.2026)
const MODES: Array<{ value: ThemePref; label: string; icon: IconName; bg: string; card: string }> = [
  { value: 'auto', label: 'Как в Telegram', icon: 'bolt', bg: 'linear-gradient(135deg, #171718 50%, #f7f7f6 50%)', card: 'transparent' },
  { value: 'light', label: 'Светлая', icon: 'sun', bg: '#f7f7f6', card: '#ffffff' },
  { value: 'dark', label: 'Тёмная', icon: 'moon', bg: '#171718', card: '#212123' },
];

export function AppearancePanel() {
  const { close } = useOverlay();
  const pref = useApp((s) => s.themePref);
  const setTheme = useApp((s) => s.setTheme);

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
                // выбранная карточка-вариант — обводкой тушью и мягкой подложкой (The Ink Mark Rule)
                padding: 8, borderRadius: 'var(--r-lg)', textAlign: 'center', color: 'var(--text)',
                background: on ? 'var(--volt-soft)' : 'var(--surface)', border: `1.5px solid ${on ? 'var(--text)' : 'var(--line)'}`,
              }}
            >
              <span style={{ display: 'block', height: 54, borderRadius: 10, background: m.bg, border: '1px solid var(--line)', position: 'relative', overflow: 'hidden' }}>
                {m.card !== 'transparent' && (
                  <span style={{ position: 'absolute', left: 8, right: 8, top: 10, height: 18, borderRadius: 6, background: m.card }} />
                )}
                <span style={{ position: 'absolute', left: 8, width: 26, bottom: 8, height: 8, borderRadius: 4, background: 'var(--volt)' }} />
              </span>
              <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5, marginTop: 8, fontSize: 'var(--t-sm)', fontWeight: 600 }}>
                <Icon name={m.icon} size={13} />
                {m.label}
              </span>
            </button>
          );
        })}
      </div>

      <SectionTitle>Звуки</SectionTitle>
      <SoundRow />

      {/* версия сборки — для поддержки («какая у тебя версия?»); из «Я» убрана */}
      <div className="mono" style={{ textAlign: 'center', fontSize: 12, color: 'var(--text-mute)', marginTop: 20 }}>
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
        <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>Звуки в тренировке</div>
        <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 2, lineHeight: 1.4 }}>
          подход засчитан, лучше прошлого раза, новый рекорд, тренировка завершена
        </div>
      </div>
      <Switch stretch on={on} onChange={setSoundEnabled} label="Звуки в тренировке" />
    </Card>
  );
}
