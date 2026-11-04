import { ProgramCatalog } from '../../components/ProgramCatalog.js';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/index.js';
import { PROGRAM_TEMPLATES, BOOK_PROGRAMS } from '@fit/shared/data';
import type { ClientProgram, ProgramDay, ProgramExercise } from '@fit/shared';
import { errorText } from '../../lib/errors.js';
import { useApp, useIsSelf } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Button, LoadError, Pill, SectionTitle, ListCard, ListRow, Segmented, Sheet, Skeleton } from '../../components/ui.js';
import { TechniqueThumb } from '../../components/TechniqueThumb.js';
import { Icon, type IconName } from '../../components/Icon.js';
import { PhaseChart } from '../../components/PhaseChart.js';
import { currentProgramWeek, todaysProgramSession, legacyPhase, repsLabel, rirLabel, tempoLabel } from '../../lib/program.js';
import { ProgramScheduleCard } from '../../components/ProgramScheduleCard.js';
import { SwapExerciseSheet, type SwapTarget } from '../../components/SwapExerciseSheet.js';
import { AddProgramExerciseSheet, type AddTarget } from '../../components/AddProgramExerciseSheet.js';
import { ClientPickList } from '../../components/ClientPicker.js';
import { LIFTS, LIFT_RU, pluralRu, carryDayEdit, numsChanged } from '@fit/domain';
import { ProgramWeeksTable, ProgramVolumeCard, ProgramWhyCard, MUSCLE_CATEGORY } from '../../components/ProgramOverview.js';
import { isTimedExercise } from '@fit/shared';

/**
 * Программа клиента: составленная ИИ-генератором на любой срок (1–16 недель)
 * или готовый шаблон на 4 недели. Недели — столбиками по фазам (вход → набор →
 * интенсив → разгрузка), любой день запускается как тренировка (там тренер свободно
 * правит).
 */
export function ProgramPanel() {
  const { ctx, close, show } = useOverlay();
  const clientId = ctx.clientId as string;
  const nav = useNavigate();
  const toast = useApp((s) => s.toast);
  const confirm = useApp((s) => s.confirm);
  const prompt = useApp((s) => s.prompt);
  const qc = useQueryClient();
  const isSelf = useIsSelf();
  // программу смотрит сам человек — занимающийся сам или клиент тренера (с 19.10.2026 он
  // составляет себе программу сам). Тренерское — отправка, заготовки, копия другому — только тренеру:
  // клиенту оно отвечало «Нет доступа к этому действию» (29.10.2026)
  const role = useApp((s) => s.session?.role);
  const own = isSelf || role === 'client';
  const coachSide = !own;
  // «Скопировать другому клиенту» — шторка выбора клиента
  const [copyOpen, setCopyOpen] = useState(false);
  const [busyTpl, setBusyTpl] = useState<string | null>(null);
  const [generating, setGenerating] = useState<string | null>(null);
  const [openWeek, setOpenWeek] = useState(1);
  const [weekPicked, setWeekPicked] = useState(false);
  const [sending, setSending] = useState(false);
  const [picking, setPicking] = useState(false); // принудительно показать выбор шаблона
  const [swap, setSwap] = useState<SwapTarget | null>(null);
  // замена из режима правки дня: куда подставить новое упражнение в черновике
  const swapDone = useRef<((fromId: string, ex: ProgramExercise) => void) | null>(null);
  // черновики дней, которые сейчас правятся: «Объём по мышцам» считает их сразу, до сохранения
  const [drafts, setDrafts] = useState<Record<number, ProgramDay>>({});
  // добавление в день: цель шторки и (в режиме правки) куда дописать добавленное в черновик
  const [adding, setAdding] = useState<{ target: AddTarget; onAdded?: (ex: ProgramExercise) => void } | null>(null);
  // занимающемуся сам — тот же короткий поток, что при первом входе (большая форма
  // там по ссылке «Больше настроек»); тренеру — сразу большая форма генератора
  const openGenerator = () => (own ? show('newProgram') : show('ai', { clientId, mode: 'program' }));

  async function sendToClient() {
    setSending(true);
    try {
      const r = await api.sendProgram(clientId);
      toast(r.sent ? 'Программа отправлена клиенту ✓' : 'Клиент не подключил Telegram');
    } catch (e) {
      toast(e instanceof Error && e.message === 'NO_TELEGRAM' ? 'Клиент не подключил Telegram' : 'Не удалось отправить');
    } finally {
      setSending(false);
    }
  }

  const { data: client } = useQuery({ queryKey: ['client', clientId], queryFn: () => api.getClient(clientId) });
  // «Мои заготовки» — только тренеру (у занимающегося сам клиентов нет)
  const { data: templates = [] } = useQuery({ queryKey: ['program-templates'], queryFn: () => api.listProgramTemplates(), enabled: coachSide });

  // Заготовка — программа, которую тренер уже собрал и правил, для следующих клиентов:
  // раньше каждую программу составляли заново (владелец 05.10 составлял их клиентам по одной)
  async function saveTemplate() {
    if (!program) return;
    const title = await prompt({ title: 'Сохранить как заготовку', message: 'Её можно будет выдать другим клиентам — веса посчитаем под каждого.', defaultValue: program.title, confirmLabel: 'Сохранить', maxLength: 60 });
    if (!title?.trim()) return;
    try {
      await api.saveProgramTemplate(clientId, title.trim());
      await qc.invalidateQueries({ queryKey: ['program-templates'] });
      toast(`Заготовка «${title.trim()}» сохранена ✓`);
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить заготовку'));
    }
  }
  async function copyTo(targetId: string) {
    if (!program) return;
    const name = qc.getQueryData<Array<{ id: string; fullName: string }>>(['clients', ''])?.find((c) => c.id === targetId)?.fullName ?? 'клиента';
    const ok = await confirm({ title: `Скопировать программу — ${name}?`, message: 'Если у клиента есть программа, эта её заменит. Дни, упражнения, подходы и повторы — как здесь, веса посчитаем под его силовые.', confirmLabel: 'Скопировать', danger: false });
    if (!ok) return;
    try {
      await api.copyProgramTo(clientId, targetId);
      setCopyOpen(false);
      await Promise.all([qc.invalidateQueries({ queryKey: ['program', targetId] }), qc.invalidateQueries({ queryKey: ['schedule'] })]);
      toast(`Программа — у ${name} ✓`);
    } catch (e) {
      toast(errorText(e, 'Не удалось скопировать'));
    }
  }
  async function fromTemplate(id: string, title: string) {
    if (busyTpl) return;
    if (program) {
      const ok = await confirm({ title: `Заменить программу на «${title}»?`, message: 'Веса посчитаем под силовые клиента. Прогресс по дням текущей программы не сохранится.', confirmLabel: 'Заменить', danger: false });
      if (!ok) return;
    }
    setBusyTpl(id);
    try {
      await api.programFromTemplate(clientId, id);
      await Promise.all([qc.invalidateQueries({ queryKey: ['program', clientId] }), qc.invalidateQueries({ queryKey: ['schedule'] })]);
      setOpenWeek(1);
      setWeekPicked(false);
      setPicking(false);
      toast('Программа по заготовке готова — веса под силовые клиента ✓');
    } catch (e) {
      toast(errorText(e, 'Не удалось выдать программу'));
    } finally {
      setBusyTpl(null);
    }
  }
  // программа из книги «РОСТ»: как в книге, веса — от силовых; сохраняется как черновик мастера
  async function fromBook(key: string, title: string) {
    if (busyTpl) return;
    if (program) {
      const ok = await confirm({ title: `Заменить программу на «${title}»?`, message: own ? 'Веса посчитаем по твоим силовым. Прогресс по дням текущей программы не сохранится.' : 'Веса посчитаем под силовые клиента. Прогресс по дням текущей программы не сохранится.', confirmLabel: 'Заменить', danger: false });
      if (!ok) return;
    }
    setBusyTpl(key);
    try {
      await api.saveProgram(clientId, await api.bookProgramDraft(clientId, key));
      await Promise.all([qc.invalidateQueries({ queryKey: ['program', clientId] }), qc.invalidateQueries({ queryKey: ['schedule'] })]);
      setOpenWeek(1);
      setWeekPicked(false);
      setPicking(false);
      toast('Программа из книги готова');
    } catch (e) {
      toast(errorText(e, 'Не удалось поставить программу'));
    } finally {
      setBusyTpl(null);
    }
  }
  async function removeTemplate(id: string, title: string) {
    const ok = await confirm({ title: `Удалить заготовку «${title}»?`, message: 'Программы, уже выданные по ней, останутся.' });
    if (!ok) return;
    try {
      await api.deleteProgramTemplate(id);
      await qc.invalidateQueries({ queryKey: ['program-templates'] });
    } catch (e) {
      toast(errorText(e, 'Не удалось удалить'));
    }
  }
  const { data: program, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['program', clientId],
    queryFn: () => api.getProgram(clientId),
  });
  // Программу назначил тренер: клиент смотрит и занимается, менять её может только тренер (canEditProgram на сервере).
  // Своя (meta.by === 'client') — как раньше
  const assigned = role === 'client' && !isSelf && !!program && program.meta?.by !== 'client';

  // по умолчанию открыта неделя, которая идёт сейчас, а не первая
  const nowWeek = currentProgramWeek(program);
  const shownWeek = weekPicked ? openWeek : nowWeek;
  // другая неделя — другие карточки дней, их черновики ушли
  useEffect(() => { setDrafts({}); }, [shownWeek]);

  async function generate(templateKey: string) {
    setGenerating(templateKey);
    try {
      await api.createProgram(clientId, templateKey);
      // программа поменялась — записи её расписания тоже (перенос, снятие, названия)
      await Promise.all([qc.invalidateQueries({ queryKey: ['program', clientId] }), qc.invalidateQueries({ queryKey: ['schedule'] })]);
      setOpenWeek(1);
      setWeekPicked(false);
      setPicking(false);
      toast('Программа готова ✓');
    } catch {
      toast('Не удалось создать программу');
    } finally {
      setGenerating(null);
    }
  }

  async function remove() {
    const ok = await confirm({ title: 'Удалить текущую программу?', message: 'Прогресс по дням программы не сохранится.' });
    if (!ok) return;
    try {
      await api.deleteProgram(clientId);
      // программа поменялась — записи её расписания тоже (перенос, снятие, названия)
      await Promise.all([qc.invalidateQueries({ queryKey: ['program', clientId] }), qc.invalidateQueries({ queryKey: ['schedule'] })]);
    } catch (e) {
      toast(errorText(e, 'Не удалось удалить программу'));
    }
  }

  function startDay(week: number, day: number) {
    close();
    // этот день стоит в расписании на сегодня — начинаем запись, а не заводим вторую тренировку
    const booked = todaysProgramSession(program);
    nav(booked && booked.week === week && booked.day === day
      ? `/clients/${clientId}/workout?session=${encodeURIComponent(booked.id)}`
      : `/clients/${clientId}/workout?pw=${week}&pd=${day}`);
  }

  // сохранение отредактированного дня: подменяем его в полном плане и шлём весь weeks.
  // Цифры — только этой недели (в остальных они свои, по росту программы), а убранное
  // упражнение по умолчанию уходит из этого дня и во всех следующих неделях: раньше оно
  // убиралось из одной недели и через неделю «возвращалось»
  // Правка дня по умолчанию идёт во все следующие недели того же дня: убранное, порядок,
  // название и цифры (прибавка подходов и повторов та же, вес — в той же пропорции, отдых —
  // тот же: рост программы и лёгкая разгрузка сохраняются). «Только в N-й» — одна неделя.
  async function saveDay(weekNum: number, dayIdx: number, updated: ProgramDay, fwd: DayForward | null) {
    if (!program) return;
    const pos = new Map(updated.exercises.map((e, i) => [e.exerciseId, i]));
    // упражнения, которые есть и в этом дне, встают в его порядке; чужие остаются на своих местах
    const reorder = (list: ProgramExercise[]) => {
      const slots = list.flatMap((e, i) => (pos.has(e.exerciseId) ? [i] : []));
      const known = slots.map((i) => list[i]!).sort((a, b) => pos.get(a.exerciseId)! - pos.get(b.exerciseId)!);
      const out = [...list];
      slots.forEach((slot, k) => { out[slot] = known[k]!; });
      return out;
    };
    const edits = new Map((fwd?.edits ?? []).map((e) => [e.before.exerciseId, e]));
    const weeks = program.weeks.map((w) => {
      if (w.week === weekNum) return { ...w, days: w.days.map((d, i) => (i === dayIdx ? updated : d)) };
      if (fwd && w.week > weekNum) {
        return {
          ...w,
          days: w.days.map((d, i) => {
            if (i !== dayIdx) return d;
            const kept = d.exercises
              .filter((e) => !fwd.removed.includes(e.exerciseId))
              .map((e) => { const ed = edits.get(e.exerciseId); return ed ? carryDayEdit(e, ed.before, ed.after) : e; });
            return { ...d, title: fwd.title ?? d.title, exercises: fwd.reorder ? reorder(kept) : kept };
          }),
        };
      }
      return w;
    });
    await api.updateProgram(clientId, weeks);
    await Promise.all([qc.invalidateQueries({ queryKey: ['program', clientId] }), qc.invalidateQueries({ queryKey: ['schedule'] })]);
    const forward = fwd ? [
      fwd.removed.length ? 'убранное' : null, fwd.edits.length ? 'цифры' : null, fwd.title ? 'название' : null, fwd.reorder ? 'порядок' : null,
    ].filter(Boolean) : [];
    toast(forward.length ? `День обновлён: ${forward.join(', ')} — и в следующих неделях ✓` : 'День обновлён ✓');
  }
  const laterWeeks = (week: number) => (program?.weeks ?? []).filter((w) => w.week > week).length;

  /* ---------- ошибка загрузки: не путаем с «программы ещё нет» ---------- */
  if (isError && !picking) {
    return (
      <Panel open onClose={close} title="Программа" subtitle="прогрессия по неделям">
        <LoadError error={error} what="программу" onRetry={() => void refetch()} />
      </Panel>
    );
  }

  /* ---------- выбор шаблона ---------- */
  if (picking || (!isLoading && !isError && !program)) {
    const env = client?.environment ?? 'gym';
    const fits = (t: (typeof PROGRAM_TEMPLATES)[number]) => t.environment === 'any' || t.environment === env;
    const sorted = [...PROGRAM_TEMPLATES].sort((a, b) => Number(fits(b)) - Number(fits(a)));
    return (
      <Panel open onClose={close} title="Программа" subtitle="ИИ, своя из заметок или готовый шаблон">
        {program && (
          <Button variant="surface" full onClick={() => setPicking(false)} style={{ marginBottom: 12 }}>
            ← Вернуться к текущей программе
          </Button>
        )}
        {/* свои заготовки — первыми: их тренер уже собрал и проверил на других клиентах */}
        {coachSide && templates.length > 0 && (
          <>
            <div style={{ fontSize: 'var(--t-sm)', fontWeight: 600, color: 'var(--text-mute)', margin: '0 2px 8px' }}>Мои заготовки</div>
            <ListCard style={{ marginBottom: 14 }}>
              {templates.map((t, i) => (
                <ListRow key={t.id} first={i === 0} onClick={() => void fromTemplate(t.id, t.title)}>
                  <span style={{ width: 36, height: 36, borderRadius: 12, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--text-dim)' }}>
                    <Icon name="copy" size={17} />
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 'var(--t-md)', overflowWrap: 'anywhere' }}>{t.title}</div>
                    <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>
                      {busyTpl === t.id ? 'считаем веса под клиента…' : `${t.weeks} нед · ${t.daysPerWeek} ${t.daysPerWeek >= 2 && t.daysPerWeek <= 4 ? 'раза' : 'раз'} в неделю · сохранена ${t.createdAt.slice(8, 10)}.${t.createdAt.slice(5, 7)}`}
                    </div>
                  </div>
                  <button
                    onClick={(e) => { e.stopPropagation(); void removeTemplate(t.id, t.title); }}
                    aria-label={`Удалить заготовку «${t.title}»`}
                    style={{ width: 44, height: 44, margin: -6, flexShrink: 0, border: 0, background: 'none', color: 'var(--text-mute)', display: 'grid', placeItems: 'center' }}
                  >
                    <Icon name="trash" size={16} />
                  </button>
                </ListRow>
              ))}
            </ListCard>
          </>
        )}
        {/* Главный путь теперь — генератор: любой срок, веса от силовых клиента.
            Шаблоны остаются ниже для тех, кому нужен быстрый стандарт. */}
        <button
          onClick={openGenerator}
          style={{
            position: 'relative', overflow: 'hidden', width: '100%', textAlign: 'left', padding: 16, marginBottom: 14,
            borderRadius: 'var(--r-lg)', border: 0, boxShadow: 'var(--card-shadow)', background: 'var(--surface)', color: 'var(--text)',
          }}
        >
          <div style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 12 }}>
            <span style={{ width: 44, height: 44, borderRadius: 14, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--text)' }}>
              <Icon name="sparkles" size={22} strokeWidth={2.2} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 650, fontSize: 'var(--t-lg)' }}>Составить с ИИ</div>
              <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-dim)', marginTop: 2, lineHeight: 1.4 }}>
                {own ? 'два вопроса — и программа на 8 недель с разгрузками' : '1–16 недель, веса от силовых клиента, разгрузки по плану'}
              </div>
            </div>
            <Icon name="chevron" size={16} style={{ color: 'var(--text-mute)', flexShrink: 0 }} />
          </div>
        </button>
        {/* своя программа — из заметок, дневника, Excel, другого приложения или по фото */}
        <button
          onClick={() => show('import', { clientId })}
          style={{
            width: '100%', textAlign: 'left', padding: 14, marginBottom: 14, borderRadius: 'var(--r-lg)',
            border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text)', display: 'flex', alignItems: 'center', gap: 12,
          }}
        >
          <span style={{ width: 44, height: 44, borderRadius: 14, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--text-dim)' }}>
            <Icon name="note" size={20} />
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 650, fontSize: 'var(--t-md)' }}>Перенести свою</div>
            <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-dim)', marginTop: 2, lineHeight: 1.4 }}>
              из заметок, Excel, другого приложения или по фото — как есть или с прогрессией
            </div>
          </div>
          <Icon name="chevron" size={16} style={{ color: 'var(--text-mute)', flexShrink: 0 }} />
        </button>
        {/* программы книги «РОСТ» — как в книге: 12 недель с освоением и лёгкой неделей */}
        <div style={{ fontSize: 'var(--t-sm)', fontWeight: 600, color: 'var(--text-mute)', margin: '4px 2px 8px' }}>
          Из книги «РОСТ»
        </div>
        <ListCard style={{ marginBottom: 14 }}>
          {BOOK_PROGRAMS.map((b, i) => (
            <ListRow key={b.key} first={i === 0} onClick={() => void fromBook(b.key, b.short)}>
              <span style={{ width: 36, height: 36, borderRadius: 12, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--text-dim)', fontWeight: 650, fontSize: 13 }}>
                {b.daysPerWeek}×
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 'var(--t-md)', overflowWrap: 'anywhere' }}>{b.short}</div>
                <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>
                  {busyTpl === b.key ? 'считаем веса…' : `${b.weeks} нед · ${b.daysPerWeek} ${b.daysPerWeek >= 2 && b.daysPerWeek <= 4 ? 'раза' : 'раз'} в неделю · ${b.who}`}
                </div>
              </div>
              <Icon name="chevron" size={16} style={{ color: 'var(--text-mute)', flexShrink: 0 }} />
            </ListRow>
          ))}
        </ListCard>
        <div style={{ fontSize: 'var(--t-sm)', fontWeight: 600, color: 'var(--text-mute)', margin: '4px 2px 8px' }}>
          Или готовый шаблон · 4 недели
        </div>
        {/* Подсказка про подстройку была карточкой в акцентной рамке и спорила
            за внимание с самим выбором. Здесь выбирают программу, а не читают
            пояснение — значит пояснение должно быть тихим. */}
        <div
          style={{
            fontSize: 'var(--t-sm)', lineHeight: 1.5, color: 'var(--text-dim)',
            background: 'var(--surface-2)', border: '1px solid var(--line)',
            borderRadius: 'var(--r-md)', padding: '10px var(--s-3)', marginBottom: 'var(--s-3)',
          }}
        >
          {own ? 'Подстройка из твоей анкеты' : 'Подстройка из карточки клиента'}: <b style={{ color: 'var(--text)' }}>{levelRu(client?.experienceLevel ?? null)}</b>
          {client?.sex ? ` · ${client.sex === 'female' ? 'жен' : 'муж'}` : ''} · {envRu(env)}.
          Веса и повторы растут 3 недели, 4-я — разгрузка. Всё можно править.
        </div>

        {/* каталог с фото и выбором по цели (облик «Монохром»); подходящие по месту занятий — первыми */}
        <ProgramCatalog templates={sorted} envRu={envRu} busyKey={generating} onPick={(key) => { if (generating == null) void generate(key); }} />
      </Panel>
    );
  }

  /* ---------- просмотр плана ---------- */
  return (
    <Panel
      open
      onClose={close}
      title={program ? program.title : 'Программа'}
      subtitle={program ? `${program.weeks.length} нед · ${program.weeks[0]?.days.length ?? 0} ${(program.weeks[0]?.days.length ?? 0) >= 2 && (program.weeks[0]?.days.length ?? 0) <= 4 ? 'раза' : 'раз'} в неделю · с ${program.createdAt.split('-').reverse().join('.')}` : 'прогрессия по неделям'}
    >
      {isLoading && (
        <div style={{ display: 'grid', gap: 12 }} aria-busy="true"><Skeleton height={120} radius={16} /><Skeleton height={88} radius={16} /><Skeleton height={88} radius={16} /></div>
      )}
      {program && (
        <>
          {/* Недели — столбиками по фазам: видно, где интенсив и где разгрузка.
              Раньше это был ряд кнопок 1–4, на 12 неделях он бы не влез. */}
          <Card style={{ padding: '12px 12px 10px', marginBottom: 10 }}>
            <PhaseChart
              weeks={program.weeks.map((w) => ({ week: w.week, phase: w.phase ?? legacyPhase(w.week, program.weeks.length) }))}
              selected={shownWeek}
              onSelect={(w) => { setOpenWeek(w); setWeekPicked(true); }}
              height={44}
            />
            <div style={{ fontSize: 'var(--t-sm)', fontWeight: 600, marginTop: 6 }}>
              {program.weeks.find((w) => w.week === shownWeek)?.label}{shownWeek === nowWeek && program.weeks.length > 1 ? ' · идёт сейчас' : ''}
            </div>
            {/* вся программа таблицей: как тают запас и объём, как растут веса главных движений */}
            <ProgramWeeksTable program={program} selected={shownWeek} now={nowWeek} onSelect={(w) => { setOpenWeek(w); setWeekPicked(true); }} />
          </Card>
          {program.meta && <ProgramWhyCard meta={program.meta} />}
          {!assigned && <ProgramScheduleCard clientId={clientId} program={program} />}
          {program.meta?.baselines && (
            <div style={{ display: 'flex', gap: 6, overflowX: 'auto', margin: '0 0 10px', paddingBottom: 2, scrollbarWidth: 'none' }}>
              {LIFTS.filter((l) => program.meta?.baselines?.[l]).map((l) => (
                <span key={l} style={{ flexShrink: 0, padding: '5px 9px', borderRadius: 10, background: 'var(--surface-2)', border: '1px solid var(--line)', fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>
                  {LIFT_RU[l]} <b className="mono" style={{ color: 'var(--text)' }}>{program.meta!.baselines![l]!.kg}</b>
                </span>
              ))}
            </div>
          )}

          {/* «живая программа»: как веса подстраивались по факту тренировок */}
          {program.meta?.adjustments && program.meta.adjustments.length > 0 && (
            <Card style={{ padding: 12, marginBottom: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 650, fontSize: 'var(--t-sm)', marginBottom: 6 }}>
                <Icon name="up" size={14} strokeWidth={2.4} style={{ color: 'var(--ready)' }} />
                Подстроено по факту тренировок
              </div>
              {program.meta.adjustments.slice(-3).reverse().map((a, i) => (
                <div key={`${a.at}-${a.lift}-${i}`} style={{ fontSize: 'var(--t-xs)', color: 'var(--text-dim)', lineHeight: 1.6 }}>
                  {a.at.slice(8, 10)}.{a.at.slice(5, 7)} · {LIFT_RU[a.lift as keyof typeof LIFT_RU] ?? a.lift}{' '}
                  <b className="mono" style={{ color: 'var(--text)' }}>{fmtKg(a.fromKg)} → {fmtKg(a.toKg)} кг</b>
                  {' '}· {a.reason === 'coach' ? (own ? 'твоя цифра' : 'цифра тренера') : 'по тренировкам'}, с недели {a.fromWeek}
                </div>
              ))}
            </Card>
          )}

          {/* дни выбранной недели */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {program.weeks.find((w) => w.week === shownWeek)?.days.map((d, di) => (
              <DayCard
                key={`${shownWeek}-${di}`}
                day={d}
                week={shownWeek}
                laterWeeks={laterWeeks(shownWeek)}
                readOnly={assigned}
                onStart={() => startDay(shownWeek, di + 1)}
                onSave={(updated, fwd) => saveDay(shownWeek, di, updated, fwd)}
                onSwap={(ex, onSwapped) => {
                  swapDone.current = onSwapped ?? null;
                  setSwap({ exerciseId: ex.exerciseId, name: ex.name, week: shownWeek, day: di + 1, existing: (drafts[di] ?? d).exercises.map((e) => e.exerciseId) });
                }}
                onDraft={(draft) => setDrafts((all) => {
                  if (!draft) { if (!(di in all)) return all; const { [di]: _gone, ...rest } = all; return rest; }
                  return { ...all, [di]: draft };
                })}
                onAdd={(existing, onAdded) => setAdding({
                  target: { week: shownWeek, day: di + 1, dayTitle: d.title, focus: d.focus, existing, laterWeeks: laterWeeks(shownWeek) },
                  onAdded,
                })}
              />
            ))}
          </div>
          <SwapExerciseSheet
            clientId={clientId}
            target={swap}
            onClose={() => { setSwap(null); swapDone.current = null; }}
            onSwapped={(fromId, ex) => swapDone.current?.(fromId, ex)}
          />
          <AddProgramExerciseSheet clientId={clientId} target={adding?.target ?? null} onClose={() => setAdding(null)} onAdded={adding?.onAdded} />

          {/* объём — показанной недели, с правкой дня, если она идёт: видно, что меняет замена */}
          {(() => {
            const w = program.weeks.find((x) => x.week === shownWeek);
            if (!w) return null;
            const days = w.days.map((d, i) => drafts[i] ?? d);
            return (
              <div style={{ marginTop: 10 }}>
                <ProgramVolumeCard
                  meta={program.meta}
                  days={days}
                  shares={program.muscles}
                  week={shownWeek}
                  deload={w.phase === 'deload'}
                  edited={Object.keys(drafts).length > 0}
                  level={(client?.experienceLevel as 'beginner' | 'intermediate' | 'advanced' | null) ?? undefined}
                  // мышце мало — «Добавить упражнение» сразу в нужный день и раздел базы
                  onAdd={assigned ? undefined : (muscle, di) => {
                    const d = w.days[di];
                    if (!d) return;
                    setAdding({ target: { week: shownWeek, day: di + 1, dayTitle: d.title, focus: d.focus, existing: d.exercises.map((e) => e.exerciseId), laterWeeks: laterWeeks(shownWeek), category: MUSCLE_CATEGORY[muscle] } });
                  }}
                />
              </div>
            );
          })()}

          {assigned && (
            <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', lineHeight: 1.45, margin: '14px 2px 0' }}>
              Эту программу ведёт тренер. Хочешь что-то поменять — напиши ему в переписке.
            </div>
          )}
          {!assigned && <SectionTitle>Управление</SectionTitle>}
          {coachSide && (
            <Button full onClick={sendToClient} disabled={sending} style={{ marginBottom: 10 }}>
              {sending ? '…' : (
              <>
                <Icon name="send" size={15} />
                Отправить клиенту в Telegram
              </>
            )}
            </Button>
          )}
          {/* четыре равные серые кнопки подряд читались стеной — теперь одним списком (DESIGN.md, Lists) */}
          {!assigned && <ListCard>
            {coachSide && <ManageRow first icon="users" title="Скопировать другому клиенту" sub="веса посчитаем под его силовые" onClick={() => setCopyOpen(true)} />}
            {coachSide && <ManageRow icon="copy" title="Сохранить как заготовку" sub={templates.length ? `в «Моих заготовках» их ${templates.length}` : 'чтобы выдавать её другим клиентам'} onClick={() => void saveTemplate()} />}
            <ManageRow first={own} icon="sparkles" title="Новая программа с ИИ" sub="заменит эту" onClick={openGenerator} />
            <ManageRow icon="note" title="Перенести из заметок или таблицы" sub="Excel, дневник, другое приложение, фото" onClick={() => show('import', { clientId })} />
            <ManageRow icon="refresh" title="Готовые шаблоны" sub="программы книги «РОСТ», заготовки и шаблоны" onClick={() => { setPicking(true); void qc.invalidateQueries({ queryKey: ['program-templates'] }); }} />
            <ManageRow icon="trash" title="Удалить программу" danger onClick={remove} />
          </ListCard>}
          {/* в body, как остальные шторки панели: внутри панели fixed считается от неё */}
          {coachSide && createPortal(
            <Sheet local open={copyOpen} onClose={() => setCopyOpen(false)} title="Кому скопировать?">
              <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', lineHeight: 1.45, margin: '-6px 0 10px' }}>
                Дни, упражнения, подходы и повторы — как здесь; веса посчитаем под силовые выбранного клиента.
              </div>
              <ClientPickList exclude={[clientId]} onPick={(id) => void copyTo(id)} empty={<div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}>Других клиентов пока нет.</div>} />
            </Sheet>,
            document.body,
          )}
          {!assigned && (
            <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.5 }}>
              Разверните день: «Добавить упражнение» — из базы (1300+) во все недели или в одну. Карандаш — поправить
              название, подходы, повторы и вес, поменять порядок стрелками, заменить на любое упражнение или убрать.
            </div>
          )}
        </>
      )}
    </Panel>
  );
}

/** Что из правки дня перенести в следующие недели того же дня. */
interface DayForward {
  removed: string[];
  edits: Array<{ before: ProgramExercise; after: ProgramExercise }>;
  title?: string;
  reorder: boolean;
}

/** Добавленное — перед упражнениями на кор (как на сервере): их оставляют на конец дня. */
function insertBeforeCore(list: ProgramExercise[], ex: ProgramExercise): ProgramExercise[] {
  if (list.some((e) => e.exerciseId === ex.exerciseId)) return list;
  const coreAt = list.findIndex((e) => e.role === 'core');
  const at = ex.role === 'core' || coreAt < 0 ? list.length : coreAt;
  return [...list.slice(0, at), ex, ...list.slice(at)];
}

function DayCard({ day, week, laterWeeks, readOnly = false, onStart, onSave, onSwap, onAdd, onDraft }: {
  day: ProgramDay;
  week: number;
  /** программа тренера у клиента: только посмотреть и начать день */
  readOnly?: boolean;
  /** недель программы после этой — от этого зависит выбор «убрать везде / только здесь» */
  laterWeeks: number;
  onStart: () => void;
  /** fwd — что перенести в следующие недели того же дня (null — только эта неделя) */
  onSave: (day: ProgramDay, fwd: DayForward | null) => Promise<void>;
  /** замена; в режиме правки — с колбэком, который подставит новое упражнение в черновик */
  onSwap: (ex: ProgramExercise, onSwapped?: (fromId: string, ex: ProgramExercise) => void) => void;
  /** черновик правки (null — правка закрыта): «Объём по мышцам» считает его сразу */
  onDraft?: (draft: ProgramDay | null) => void;
  /** открыть «Добавить упражнение»: что уже есть в дне и куда дописать добавленное */
  onAdd: (existing: string[], onAdded?: (ex: ProgramExercise) => void) => void;
}) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<ProgramDay>(day);
  const [saving, setSaving] = useState(false);
  // куда идут изменения: во все недели с этой (по умолчанию) или только в эту
  const [scope, setScope] = useState<'forward' | 'week'>('forward');
  const toast = useApp((s) => s.toast);
  // убрано в черновике относительно того, что сейчас в программе (с учётом добавленного)
  const removed = editing ? day.exercises.filter((e) => !draft.exercises.some((x) => x.exerciseId === e.exerciseId)).map((e) => e.exerciseId) : [];
  // порядок общих упражнений поменялся — его переносим и в следующие недели
  const common = (list: ProgramExercise[], other: ProgramExercise[]) => list.map((e) => e.exerciseId).filter((id) => other.some((x) => x.exerciseId === id));
  const reordered = editing && common(day.exercises, draft.exercises).join() !== common(draft.exercises, day.exercises).join();
  // цифры и название, поменянные в черновике
  const edits = editing
    ? draft.exercises.flatMap((after) => { const before = day.exercises.find((e) => e.exerciseId === after.exerciseId); return before && numsChanged(before, after) ? [{ before, after }] : []; })
    : [];
  const title = draft.title.trim();
  const titleChanged = editing && Boolean(title) && title !== day.title;
  const anyForward = removed.length > 0 || edits.length > 0 || titleChanged || reordered;
  const draftRef = useRef(onDraft);
  draftRef.current = onDraft;
  useEffect(() => { draftRef.current?.(editing ? draft : null); }, [editing, draft]);

  function startEdit(e?: unknown) {
    (e as React.MouseEvent)?.stopPropagation?.();
    setDraft(day);
    setScope('forward');
    setOpen(true);
    setEditing(true);
  }
  function patchEx(i: number, patch: Partial<ProgramExercise>) {
    setDraft((d) => ({ ...d, exercises: d.exercises.map((ex, j) => (j === i ? { ...ex, ...patch } : ex)) }));
  }
  function removeEx(i: number) {
    setDraft((d) => ({ ...d, exercises: d.exercises.filter((_, j) => j !== i) }));
  }
  function moveEx(i: number, by: -1 | 1) {
    setDraft((d) => {
      const j = i + by;
      if (j < 0 || j >= d.exercises.length) return d;
      const list = [...d.exercises];
      [list[i], list[j]] = [list[j]!, list[i]!];
      return { ...d, exercises: list };
    });
  }
  // заменено из правки: сервер уже поменял упражнение во всех неделях, в черновике —
  // то же место, подходы и повторы черновика, вес — посчитанный под новое упражнение
  function swapped(fromId: string, ex: ProgramExercise) {
    setDraft((d) => ({
      ...d,
      exercises: d.exercises.map((x) => (x.exerciseId === fromId ? { ...x, exerciseId: ex.exerciseId, name: ex.name, mediaId: ex.mediaId, weightKg: ex.weightKg } : x)),
    }));
  }
  async function save() {
    setSaving(true);
    try {
      await onSave(
        { ...draft, title: title || day.title },
        laterWeeks > 0 && scope === 'forward' && anyForward ? { removed, edits, title: titleChanged ? title : undefined, reorder: reordered } : null,
      );
      setEditing(false);
    } catch (e) {
      // раньше ошибка сохранения проходила молча: правка не закрывалась, и не было понятно почему
      toast(errorText(e, 'Не удалось сохранить день'));
    } finally {
      setSaving(false);
    }
  }

  if (editing) {
    return (
      <Card style={{ padding: 12, border: '1px solid var(--text)' }}>
        <input
          value={draft.title}
          onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
          placeholder="Название дня"
          style={{ ...numInput, width: '100%', fontWeight: 600, fontSize: 14, marginBottom: 10 }}
        />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {draft.exercises.map((ex, i) => (
            <div key={ex.exerciseId} style={{ display: 'flex', gap: 6, padding: '6px 8px 6px 6px', borderRadius: 10, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
              {/* порядок — стрелками: перетаскивание пальцем в шторке Telegram срывается в прокрутку */}
              <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 4, flexShrink: 0 }}>
                <EditIconButton icon="up" label={`Выше: «${ex.name}»`} disabled={i === 0} onClick={() => moveEx(i, -1)} />
                <EditIconButton icon="down" label={`Ниже: «${ex.name}»`} disabled={i === draft.exercises.length - 1} onClick={() => moveEx(i, 1)} />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <div style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 600, lineHeight: 1.3, overflowWrap: 'anywhere' }}>{ex.name}</div>
                  {/* заменить на любое упражнение — прямо из правки (раньше только вне её) */}
                  <EditIconButton icon="refresh" label={`Заменить «${ex.name}»`} onClick={() => onSwap(ex, swapped)} />
                  <EditIconButton icon="close" label={`Убрать «${ex.name}»`} danger onClick={() => removeEx(i)} />
                </div>
                {/* отдых тоже правится: его подхватит таймер отдыха на тренировке */}
                <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                  <NumBox label="сет" value={ex.sets} min={1} max={12} onChange={(v) => patchEx(i, { sets: v })} />
                  {/* у планки и прочего «на время» — секунды, шаг 5 */}
                  {isTimedExercise(ex.name)
                    ? <NumBox label="сек" value={ex.reps} min={5} max={600} step={5} onChange={(v) => patchEx(i, { reps: v, repsMin: undefined, repsMax: undefined })} />
                    : <NumBox label="повт" value={ex.reps} min={1} max={50} onChange={(v) => patchEx(i, { reps: v, repsMin: undefined, repsMax: undefined })} />}
                  <NumBox label="кг" value={ex.weightKg ?? 0} min={0} max={500} step={2.5} onChange={(v) => patchEx(i, { weightKg: v || null })} />
                  <NumBox label="отдых, с" value={ex.restSeconds} min={15} max={600} step={15} onChange={(v) => patchEx(i, { restSeconds: v })} />
                </div>
              </div>
            </div>
          ))}
          {draft.exercises.length === 0 && (
            <div style={{ fontSize: 13, color: 'var(--text-mute)', padding: '4px 2px' }}>Все упражнения убраны — добавьте новые кнопкой ниже.</div>
          )}
          <AddExerciseButton onClick={() => onAdd(
            [...new Set([...day.exercises, ...draft.exercises].map((e) => e.exerciseId))],
            (ex) => setDraft((d) => ({ ...d, exercises: insertBeforeCore(d.exercises, ex) })),
          )} />
        </div>
        {/* один выбор на все изменения дня: раньше «убранное» шло в следующие недели, а цифры —
            нет, и «4 подхода вместо 3» приходилось ставить в каждой неделе */}
        {laterWeeks > 0 && anyForward && (
          <div style={{ marginTop: 10 }}>
            <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginBottom: 6 }}>Изменения:</div>
            <Segmented
              value={scope}
              onChange={setScope}
              options={[
                { value: 'forward', label: `Во всех с ${week}-й недели` },
                { value: 'week', label: `Только в ${week}-й` },
              ]}
            />
            <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 6, lineHeight: 1.45 }}>
              {scope === 'forward'
                ? `${edits.length ? 'Рост сохранится: прибавка подходов и повторов та же, вес — в той же пропорции, разгрузка останется лёгкой. ' : ''}В неделях, где этого упражнения нет, ничего не поменяется.`
                : `Остальные недели останутся как были.`}
            </div>
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <Button variant="surface" full disabled={saving} onClick={() => setEditing(false)}>Отмена</Button>
          <Button full disabled={saving} onClick={save}>{saving ? '…' : 'Сохранить'}</Button>
        </div>
      </Card>
    );
  }

  // темп у всех упражнений дня одинаковый — пишем его один раз под названием, а не в каждой строке
  const tempos = new Set(day.exercises.map((e) => e.tempo).filter(Boolean));
  const dayTempo = tempos.size === 1 && day.exercises.filter((e) => e.role !== 'core').every((e) => e.tempo) ? [...tempos][0]! : null;
  return (
    <Card style={{ padding: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }} onClick={() => setOpen(!open)}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 14 }}>{day.title}</div>
          <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 2 }}>
            {[day.focus.join(' · '), pluralRu(day.exercises.length, 'упражнение', 'упражнения', 'упражнений'), dayTempo ? tempoLabel(dayTempo) : null].filter(Boolean).join(' · ')}
          </div>
        </div>
        <span style={{ color: 'var(--text-mute)', display: 'grid', placeItems: 'center', transform: open ? 'rotate(-90deg)' : 'rotate(90deg)', transition: 'transform .18s ease' }}>
          <Icon name="chevron" size={14} strokeWidth={2.2} />
        </span>
        {/* видимая плашка 36 px внутри цели 44 px (DESIGN.md, Icon button): раньше цель была 36 —
            промахом по «пуску» открывалась правка дня. Отрицательные поля держат ряд прежним */}
        {!readOnly && <button
          onClick={startEdit}
          aria-label="Редактировать день"
          style={{ width: 44, height: 44, margin: -4, padding: 0, border: 0, background: 'none', display: 'grid', placeItems: 'center', flexShrink: 0 }}
        >
          <span style={{ width: 36, height: 36, borderRadius: 10, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--text-mute)', display: 'grid', placeItems: 'center' }}>
            <Icon name="edit" size={15} />
          </span>
        </button>}
        {/* Кнопка дня была залитой акцентной — на экране их выходило три подряд
            плюс зелёная «Отправить клиенту». Четыре одинаково громких пятна, и
            выбирать не помогает ни одно: дни различаются названием, а не цветом.
            Оставляем акцент только значку, заливку — одной главной кнопке внизу. */}
        <button
          onClick={(e) => { e.stopPropagation(); onStart(); }}
          aria-label={`Начать день «${day.title}»`}
          // справа без отрицательного поля: оно выводило кнопку на 4 px за край карточки
          style={{ height: 44, margin: '-4px 0 -4px -4px', padding: 0, border: 0, background: 'none', display: 'grid', placeItems: 'center', flexShrink: 0 }}
        >
          {/* подписью, а не голым ▶: тренер не догадывался, что любой день можно начать (09.10.2026) */}
          <span style={{ height: 36, padding: '0 12px', borderRadius: 999, display: 'inline-flex', alignItems: 'center', gap: 5, background: 'var(--surface-2)', color: 'var(--text)', fontSize: 14, fontWeight: 650 }}>
            <Icon name="play" size={12} strokeWidth={2.6} />
            Начать
          </span>
        </button>
      </div>
      {open && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
          {day.exercises.map((ex, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 8px', borderRadius: 10, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
              <TechniqueThumb mediaId={ex.mediaId} exerciseId={ex.exerciseId} size={36} radius={9} animate={false} />
              {/* название переносится, а не обрезается: «Тяга штанги в нак…» не прочитать */}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 14, fontWeight: 600, lineHeight: 1.3, overflowWrap: 'anywhere' }}>{ex.name}</div>
              </div>
              <span style={{ textAlign: 'right', flexShrink: 0 }}>
                <span className="mono" style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--text-dim)' }}>
                  {ex.sets}×{repsLabel(ex)}{ex.weightKg ? ` · ${fmtKg(ex.weightKg)} кг` : ''}
                </span>
                {ex.targetRpe != null && <span style={{ display: 'block', fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>{rirLabel(ex.targetRpe)}</span>}
                {ex.tempo && ex.tempo !== dayTempo && <span className="mono" style={{ display: 'block', fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>{tempoLabel(ex.tempo)}</span>}
              </span>
              {/* замена в один тап: те же мышцы, вес пересчитан во всех неделях */}
              {!readOnly && <button
                onClick={() => onSwap(ex)}
                aria-label={`Заменить «${ex.name}»`}
                style={{ width: 34, height: 34, flexShrink: 0, borderRadius: 9, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text-dim)', display: 'grid', placeItems: 'center' }}
              >
                <Icon name="refresh" size={15} />
              </button>}
            </div>
          ))}
          {!readOnly && <AddExerciseButton onClick={() => onAdd(day.exercises.map((e) => e.exerciseId))} />}
        </div>
      )}
    </Card>
  );
}

/** Строка «Управления»: значок на лунке, название, пояснение; «удалить» — тоном «устал» на значке. */
function ManageRow({ icon, title, sub, onClick, first, danger }: { icon: IconName; title: string; sub?: string; onClick: () => void; first?: boolean; danger?: boolean }) {
  return (
    <ListRow first={first} onClick={onClick}>
      <span style={{ width: 36, height: 36, borderRadius: 12, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: danger ? 'var(--fatigued)' : 'var(--text-dim)' }}>
        <Icon name={icon} size={17} />
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>{title}</div>
        {sub && <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>{sub}</div>}
      </div>
      {!danger && <Icon name="chevron" size={16} color="var(--text-mute)" />}
    </ListRow>
  );
}

/** Кнопка-значок в строке правки: плашка 32 px на белом, «убрать» — тоном «устал». */
function EditIconButton({ icon, label, onClick, disabled, danger }: { icon: IconName; label: string; onClick: () => void; disabled?: boolean; danger?: boolean }) {
  return (
    <button
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      disabled={disabled}
      aria-label={label}
      style={{
        width: 32, height: 32, flexShrink: 0, padding: 0, borderRadius: 9, border: '1px solid var(--line)', background: 'var(--surface)',
        color: danger ? 'var(--fatigued)' : 'var(--text-dim)', display: 'grid', placeItems: 'center', opacity: disabled ? 0.35 : 1,
      }}
    >
      <Icon name={icon} size={14} strokeWidth={2.2} />
    </button>
  );
}

/** «+ Добавить упражнение» в конце дня — пунктиром, как пустое место в списке. */
function AddExerciseButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      style={{
        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, width: '100%', minHeight: 40, borderRadius: 10,
        border: '1.5px dashed var(--line)', background: 'none', color: 'var(--text)', fontSize: 14, fontWeight: 600,
      }}
    >
      <Icon name="plus" size={15} strokeWidth={2.4} />
      Добавить упражнение
    </button>
  );
}

/** Компактное числовое поле с подписью для правки сет/повт/вес в дне программы. */
function NumBox({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void }) {
  // текстом, а не type="number": такое поле показывало «37.5» с точкой (а пишем «37,5») и не
  // давало поставить запятую. Принимаем и запятую, и точку; пока печатают — как напечатали
  const [text, setText] = useState(fmtKg(value));
  useEffect(() => {
    if (Number(text.replace(',', '.')) !== value) setText(fmtKg(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <label style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1, flexShrink: 0 }}>
      <input
        type="text"
        value={text}
        inputMode="decimal"
        aria-label={label}
        onChange={(e) => {
          const raw = e.target.value.replace(/[^\d.,]/g, '');
          setText(raw);
          const v = Number(raw.replace(',', '.'));
          if (raw !== '' && Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v)));
        }}
        onBlur={() => setText(fmtKg(value))}
        className="num-plain"
        style={{ ...numInput, width: 46, textAlign: 'center' }}
      />
      <span style={{ fontSize: 12, color: 'var(--text-mute)' }}>{label}</span>
    </label>
  );
}

const numInput: React.CSSProperties = {
  padding: '7px 6px', borderRadius: 8, border: '1px solid var(--line)',
  background: 'var(--surface)', color: 'var(--text)', fontSize: 14, fontFamily: 'inherit',
};

function levelRu(l: string | null): string {
  return l === 'beginner' ? 'новичок' : l === 'advanced' ? 'опытный' : l === 'intermediate' ? 'средний уровень' : 'уровень не задан';
}
function envRu(e: string): string {
  return e === 'home' ? 'дом' : e === 'studio' ? 'студия' : e === 'any' ? 'зал/дом' : 'зал';
}

const fmtKg = (n: number) => String(n).replace('.', ',');
