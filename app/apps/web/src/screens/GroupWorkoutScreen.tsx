import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/index.js';
import type { Workout, WorkoutExercise } from '@fit/shared';
import { useApp } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { useGroup } from '../store/group.js';
import { Header } from '../components/Header.js';
import { readinessStatus } from '@fit/domain';
import { Card, Button, Chip, Pill, SectionTitle, Stepper, Avatar, EmptyState } from '../components/ui.js';
import { TechniqueThumb } from '../components/TechniqueThumb.js';
import { photoUrl } from '../lib/media.js';
import { isWorkoutBusy } from '../lib/startedWorkout.js';
import { Icon } from '../components/Icon.js';

const rnd = () => Math.random().toString(36).slice(2, 8);
const initials = (name: string) => name.split(' ').slice(0, 2).map((w) => w[0]).join('').toUpperCase();

const STATUS_DOT: Record<string, string> = {
  ready: 'var(--ready)',
  partial: 'var(--partial)',
  fatigued: 'var(--fatigued)',
};

/**
 * Совместная тренировка: тренер ведёт двоих-четверых по одному плану и отмечает
 * подход сразу всем. По завершении каждому клиенту пишется своя тренировка —
 * готовность мышц, рекорды и отчёты считаются как обычно, персонально.
 */
export function GroupWorkoutScreen() {
  const nav = useNavigate();
  const toast = useApp((s) => s.toast);
  const show = useOverlay((s) => s.show);
  const { members, exercises } = useGroup();
  const start = useGroup((s) => s.start);
  const addSet = useGroup((s) => s.addSet);
  const stepSet = useGroup((s) => s.stepSet);
  const toggleDone = useGroup((s) => s.toggleDone);
  const toggleAll = useGroup((s) => s.toggleAll);
  const copyToAll = useGroup((s) => s.copyToAll);
  const removeExercise = useGroup((s) => s.removeExercise);
  const clear = useGroup((s) => s.clear);
  const [finishing, setFinishing] = useState(false);
  const confirm = useApp((s) => s.confirm);
  // кто уже записан и чья тренировка уже начата — чтобы повтор после сбоя не плодил копии
  const recorded = useRef(new Set<string>());
  const started = useRef(new Map<string, Workout>());

  const { data: clients = [] } = useQuery({ queryKey: ['clients', ''], queryFn: () => api.listClients() });
  const [picked, setPicked] = useState<string[]>([]);

  /* ---------------------------- выбор участников ---------------------------- */
  if (members.length === 0) {
    return (
      <>
        <Header back title="Совместная тренировка" />
        <div className="screen">
          <Card>
            <SectionTitle icon="users">Кто тренируется вместе</SectionTitle>
            {/* Строки такие же, как в списке клиентов: аватар, цель и готовность.
                Раньше здесь были только инициалы и имя — тренер выбирал вслепую,
                хотя готовность как раз и решает, кого ставить в пару. */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {clients.map((c) => {
                const on = picked.includes(c.id);
                const st = readinessStatus(c.avgReadiness);
                return (
                  <button
                    key={c.id}
                    onClick={() => setPicked((p) => (on ? p.filter((x) => x !== c.id) : [...p, c.id]))}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10, padding: 10, borderRadius: 12,
                      border: `1.5px solid ${on ? 'var(--text)' : 'var(--line)'}`,
                      background: on ? 'var(--volt-soft)' : 'var(--surface)', textAlign: 'left', width: '100%',
                    }}
                  >
                    <Avatar name={c.fullName} size={38} src={c.avatarFileId ? photoUrl(c.avatarFileId) : null} dot={st ? STATUS_DOT[st] : 'var(--idle)'} />
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: 'block', fontSize: 14, fontWeight: 600 }}>{c.fullName}</span>
                      <span style={{ overflowWrap: 'break-word', display: 'block', fontSize: 12, color: 'var(--text-mute)' }}>
                        {[c.primaryGoal, c.lastVisit].filter(Boolean).join(' · ') || 'цель не задана'}
                      </span>
                    </span>
                    <span
                      className="num"
                      style={{ fontSize: 15, fontWeight: 650, flexShrink: 0, color: 'var(--text)' }}
                    >
                      {c.avgReadiness ?? '—'}
                    </span>
                    <span
                      style={{
                        width: 22, height: 22, borderRadius: 7, flexShrink: 0, display: 'grid', placeItems: 'center',
                        background: on ? 'var(--text)' : 'transparent', color: 'var(--bg)',
                        border: on ? 'none' : '1.5px solid var(--line)',
                      }}
                    >
                      {on && <Icon name="check" size={14} strokeWidth={2.6} />}
                    </span>
                  </button>
                );
              })}
              {clients.length === 0 && (
                <div style={{ fontSize: 14, color: 'var(--text-mute)' }}>Сначала добавьте клиентов.</div>
              )}
            </div>
            <Button
              full
              style={{ marginTop: 14, minHeight: 50 }}
              disabled={picked.length < 2}
              onClick={() => start(picked.map((id) => ({ id, name: clients.find((c) => c.id === id)?.fullName ?? 'Клиент' })))}
            >
              {picked.length < 2 ? 'Выберите минимум двоих' : (
                <>
                  <Icon name="play" size={15} strokeWidth={2.2} />
                  {`Начать · ${picked.length} чел.`}
                </>
              )}
            </Button>
          </Card>
        </div>
      </>
    );
  }

  /* ------------------------------ ведение ------------------------------ */
  // Каждому участнику пишется своя тренировка: начать → сохранить подходы → завершить.
  // Раньше первая же ошибка (пропала связь) обрывала цикл: у одних тренировка записана,
  // у других нет, а повторное «Завершить всем» записывало первым вторую копию. Теперь
  // помним, кто уже записан и чья тренировка уже начата, и повтор доделывает остальных.
  async function finish() {
    if (finishing) return;
    setFinishing(true);
    const failed: string[] = [];
    // у участника уже идёт своя тренировка (ведёт на телефоне): поверх неё групповую не пишем
    const busy: string[] = [];
    for (const m of members) {
      if (recorded.current.has(m.id)) continue;
      try {
        const w = started.current.get(m.id) ?? await api.startWorkout(m.id);
        started.current.set(m.id, w);
        const list: WorkoutExercise[] = exercises.map((e, i) => ({
          id: `we_${rnd()}`,
          exerciseId: e.exerciseId,
          name: e.name,
          muscles: [],
          mediaId: e.mediaId,
          orderIndex: i + 1,
          prev: null,
          sets: e.sets.map((s, si) => ({
            id: `set_${rnd()}`, setIndex: si + 1, weight: s.weight[m.id] ?? 0, reps: s.reps[m.id] ?? 0,
            rpe: null, done: Boolean(s.done[m.id]),
          })),
        }));
        await api.saveWorkout({ ...w, exercises: list });
        await api.completeWorkout(w.id);
        recorded.current.add(m.id);
      } catch (e) {
        (isWorkoutBusy(e) ? busy : failed).push(m.name);
      }
    }
    setFinishing(false);
    if (failed.length === 0 && busy.length === 0) {
      toast(`Готово — записано тренировок: ${members.length}`);
      recorded.current.clear();
      started.current.clear();
      clear();
      nav('/clients');
      return;
    }
    if (busy.length > 0) {
      toast(`Не записано: ${busy.join(', ')} — уже идёт другая тренировка. Завершите её и нажмите «Завершить всем» ещё раз${failed.length ? `. Нет связи: ${failed.join(', ')}` : ''}`);
      return;
    }
    toast(`Не записано: ${failed.join(', ')}. Нажмите «Завершить всем» ещё раз — остальные уже сохранены`);
  }

  async function cancel() {
    const saved = recorded.current.size;
    const ok = await confirm({
      title: 'Отменить совместную тренировку?',
      message: saved > 0
        ? `Уже записанные тренировки (${saved}) останутся, отметки остальных пропадут.`
        : 'Все отметки подходов пропадут.',
      confirmLabel: 'Отменить тренировку',
      cancelLabel: 'Продолжить',
      danger: true,
    });
    if (!ok) return;
    recorded.current.clear();
    started.current.clear();
    clear();
    nav('/clients');
  }

  const totalDone = exercises.reduce(
    (a, e) => a + e.sets.reduce((b, s) => b + members.filter((m) => s.done[m.id]).length, 0), 0,
  );
  const totalPlanned = exercises.reduce((a, e) => a + e.sets.length * members.length, 0);

  return (
    <>
      <Header back title="Совместная" />
      <div className="screen" style={{ paddingBottom: 'calc(110px + env(safe-area-inset-bottom, 0px))' }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
          {members.map((m) => <Pill key={m.id} bg="var(--volt-soft)" color="var(--text-dim)">{m.name}</Pill>)}
          <Pill>{totalDone}/{totalPlanned} отметок</Pill>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {exercises.map((e) => (
            <Card key={e.id} style={{ padding: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                <TechniqueThumb mediaId={e.mediaId} exerciseId={e.exerciseId} size={40} />
                <div style={{ flex: 1, minWidth: 0, fontWeight: 600, fontSize: 14 }}>{e.name}</div>
                <button
                  onClick={() => removeExercise(e.id)}
                  style={{ width: 28, height: 28, borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--fatigued)', display: 'grid', placeItems: 'center' }}
                >
                  <Icon name="close" size={15} strokeWidth={2.2} />
                </button>
              </div>

              {/* Вес и повторы — у каждого участника свои: раньше было общее число на
                  подход, и послабее приходилось либо перегружаться, либо тянуть
                  напарника вниз. «Копировать» переносит значение одного всем
                  остальным — частый случай: общая разминка одним весом. */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {e.sets.map((s, si) => {
                  const allDone = members.every((m) => s.done[m.id]);
                  return (
                    <div key={s.id} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span className="mono" style={{ fontSize: 12, color: 'var(--text-mute)' }}>Подход {si + 1}</span>
                        <button
                          onClick={() => toggleAll(e.id, s.id)}
                          title="Отметить всем"
                          style={{
                            marginLeft: 'auto', width: 28, height: 28, borderRadius: 9, fontSize: 13,
                            border: `1px solid ${allDone ? 'transparent' : 'var(--line)'}`,
                            background: allDone ? 'var(--text)' : 'var(--surface-2)',
                            color: allDone ? 'var(--bg)' : 'var(--text-dim)',
                            display: 'grid', placeItems: 'center',
                          }}
                        >
                          <Icon name="check" size={13} strokeWidth={2.6} />
                        </button>
                      </div>
                      {members.map((m) => {
                        const on = Boolean(s.done[m.id]);
                        return (
                          <div key={m.id} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                            <span
                              title={m.name}
                              style={{
                                width: 26, height: 26, borderRadius: 8, fontSize: 'var(--t-xs)', fontWeight: 650,
                                display: 'grid', placeItems: 'center', flexShrink: 0,
                                background: 'var(--surface-2)', color: 'var(--text-mute)',
                              }}
                            >
                              {initials(m.name)}
                            </span>
                            <Stepper
                              value={s.weight[m.id] ?? 0}
                              width={44}
                              compact
                              format={(v) => `${v}кг`}
                              onStep={(d) => stepSet(e.id, s.id, m.id, 'weight', d)}
                            />
                            <Stepper
                              value={s.reps[m.id] ?? 0}
                              width={24}
                              compact
                              onStep={(d) => stepSet(e.id, s.id, m.id, 'reps', d)}
                            />
                            {members.length > 1 && (
                              <button
                                onClick={() => copyToAll(e.id, s.id, m.id)}
                                title="Скопировать этот вес и повторы всем"
                                style={{ width: 26, height: 26, borderRadius: 8, color: 'var(--text-mute)', display: 'grid', placeItems: 'center', flexShrink: 0, background: 'none', border: 'none' }}
                              >
                                <Icon name="copy" size={13} strokeWidth={1.9} />
                              </button>
                            )}
                            <button
                              onClick={() => toggleDone(e.id, s.id, m.id)}
                              title={on ? 'Отменить подход' : 'Отметить подход'}
                              style={{
                                width: 28, height: 28, marginLeft: 'auto', borderRadius: 9, flexShrink: 0,
                                border: `1px solid ${on ? 'transparent' : 'var(--line)'}`,
                                background: on ? 'var(--text)' : 'var(--surface-2)',
                                color: on ? 'var(--bg)' : 'var(--text-mute)',
                                display: 'grid', placeItems: 'center',
                              }}
                            >
                              <Icon name="check" size={13} strokeWidth={2.6} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>

              <button
                onClick={() => addSet(e.id)}
                style={{ width: '100%', minHeight: 36, marginTop: 10, borderRadius: 10, border: '1px dashed var(--line)', background: 'transparent', color: 'var(--text-mute)', fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
              >
                <Icon name="plus" size={13} strokeWidth={2.4} />
                Подход
              </button>
            </Card>
          ))}

          {exercises.length === 0 && (
            <EmptyState
              icon="users"
              title="План пустой"
              description="Добавьте упражнения — план один на всех, отметки у каждого свои."
            />
          )}
        </div>

        <Button variant="surface" full style={{ marginTop: 12, minHeight: 48, borderStyle: 'dashed' }} onClick={() => show('db', { mode: 'group' })}>
          <Icon name="plus" size={16} strokeWidth={2.2} />
          Добавить упражнение
        </Button>

        <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
          <Button variant="surface" full onClick={() => void cancel()}>Отменить</Button>
          <Button full disabled={finishing || exercises.length === 0} onClick={finish}>
            {finishing ? 'Записываю…' : (
              <>
                <Icon name="check" size={16} strokeWidth={2.4} />
                Завершить всем
              </>
            )}
          </Button>
        </div>
      </div>
    </>
  );
}

/** Чип-подсказка для пустого состояния выбора (используется в тестах вёрстки). */
export function GroupHint() {
  return <Chip label="совместная" />;
}
