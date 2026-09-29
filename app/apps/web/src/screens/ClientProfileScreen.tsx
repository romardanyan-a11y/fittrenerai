import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Client } from '@fit/shared';
import { useParams, useNavigate } from 'react-router-dom';
import { api } from '../api/index.js';
import {
  readinessColor, readinessTextColor, readinessStatus, readinessLabel, averageReadiness, daysUntilReadiness, projectReadiness,
} from '@fit/domain';
import { MUSCLE_GROUPS } from '@fit/shared/data';
import type { MuscleReadiness, MuscleSlug } from '@fit/shared';
import { useApp } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { useBuilder } from '../store/builder.js';
import { fmtRecoveryEta, fmtDateShort } from '../lib/dates.js';
import { TrendChart } from '../components/TrendChart.js';
import { Header } from '../components/Header.js';
import { Icon, type IconName } from '../components/Icon.js';
import { TodayAdvice } from '../components/TodayAdvice.js';
import { haptics } from '../platform/telegram.js';
import { Card, Button, Pill, Segmented, SectionTitle, ScrollRow, Ring, ListCard, ListRow, Sheet } from '../components/ui.js';
import { MuscleMap, ReadinessLegend } from '../components/MuscleMap.js';
import { TechniqueThumb } from '../components/TechniqueThumb.js';
import { useTransitionNav, vtName } from '../lib/transitions.js';
import { DayHero } from '../components/Momentum.js';
import { AnketaCard } from '../components/AnketaCard.js';
import { upcomingProgramDay } from '../lib/program.js';
import { sessionRoute } from '../lib/startSession.js';

export function ClientProfileScreen() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const theme = useApp((s) => s.theme);
  const show = useOverlay((s) => s.show);
  const [recoveryView, setRecoveryView] = useState<'anatomy' | 'grid'>('anatomy');
  const [previewDays, setPreviewDays] = useState(0);
  const [moreOpen, setMoreOpen] = useState(false);
  /** Пункт из «Ещё»: шторка уезжает, потом открывается панель — не поверх неё. */
  const fromMore = (action: () => void) => { setMoreOpen(false); setTimeout(action, 180); };

  const go = useTransitionNav();
  const qc = useQueryClient();
  // Пока карточка грузится, шапку рисуем по строке из списка клиентов: имя и
  // готовность там уже есть. Без этого переход из списка приземлялся на
  // «Загрузка профиля…», и кольцу с именем некуда было перелететь.
  const { data: client } = useQuery({
    queryKey: ['client', id],
    queryFn: () => api.getClient(id),
    placeholderData: () =>
      qc.getQueriesData<Client[]>({ queryKey: ['clients'] })
        .flatMap(([, list]) => list ?? [])
        .find((c) => c.id === id),
  });
  const { data: readiness = [], isSuccess: readinessLoaded } = useQuery({ queryKey: ['readiness', id], queryFn: () => api.getReadiness(id) });
  const { data: readinessHistory = [] } = useQuery({ queryKey: ['readiness-history', id], queryFn: () => api.getReadinessHistory(id) });
  const { data: constraints = [] } = useQuery({ queryKey: ['constraints', id], queryFn: () => api.getConstraints(id) });
  const { data: recent = [] } = useQuery({ queryKey: ['recent', id], queryFn: () => api.getRecentWorkouts(id) });
  const { data: assigned = [] } = useQuery({ queryKey: ['assigned', id], queryFn: () => api.getAssignedWorkouts(id) });
  const { data: program } = useQuery({ queryKey: ['program', id], queryFn: () => api.getProgram(id) });
  const { data: packages = [] } = useQuery({ queryKey: ['packages', id], queryFn: () => api.getPackages(id) });
  const { data: templates = [] } = useQuery({ queryKey: ['templates'], queryFn: () => api.getTemplates() });
  // тот же ключ, что и внутри CheckInStrip — react-query дедуплицирует запрос
  const { data: todayCheckin } = useQuery({ queryKey: ['checkin-today', id], queryFn: () => api.getTodayCheckIn(id) });
  // нижняя «Начать тренировку» дублировала бы кнопку большой карточки программы —
  // показываем её, только когда карточка уехала за экран
  const [heroEl, setHeroEl] = useState<HTMLDivElement | null>(null);
  const [heroVisible, setHeroVisible] = useState(false);
  useEffect(() => {
    if (!heroEl || typeof IntersectionObserver === 'undefined') { setHeroVisible(false); return; }
    const io = new IntersectionObserver(([e]) => setHeroVisible(!!e?.isIntersecting), { threshold: 0.15 });
    io.observe(heroEl);
    return () => io.disconnect();
  }, [heroEl]);
  const activePkg = packages.find((p) => p.status === 'active');
  const pkgLeft = activePkg ? activePkg.totalSessions - activePkg.usedSessions : null;

  if (!client) {
    return (
      <>
        <Header back />
        <div className="screen" style={{ display: 'grid', placeItems: 'center', minHeight: '50vh', color: 'var(--text-mute)', fontSize: 13 }}>
          Загрузка профиля…
        </div>
      </>
    );
  }

  const next = upcomingProgramDay(program);
  async function startNext() {
    if (!next) return;
    const to = await sessionRoute(id, next.session?.id);
    if (!to) return;
    // без записи в расписании — день программы по номеру, веса подставит экран тренировки
    go(!next.session && to === `/clients/${id}/workout` ? `${to}?pw=${next.week}&pd=${next.dayNumber}` : to);
  }

  // до ответа по мышцам — средняя из списка, чтобы кольцо не мигало «—» → число
  const avg = readinessLoaded ? averageReadiness(readiness.map((r) => r.score)) : client.avgReadiness ?? null;
  const fatigued = [...readiness].filter((r) => r.score != null).sort((a, b) => (a.score! - b.score!))[0];
  // персональный множитель восстановления клиента (одинаков для всех мышц) — с бэка
  const recoveryMult = readiness[0]?.recoveryMultiplier ?? 1;

  // предпросмотр «как будет через N дней» — та же готовность, спроецированная decay вперёд без новой нагрузки
  const previewReadiness: MuscleReadiness[] = previewDays === 0 ? readiness : readiness.map((r) => {
    if (r.score == null) return r;
    const score = projectReadiness(r.muscle, r.score, previewDays, recoveryMult);
    return { ...r, score, status: readinessStatus(score) };
  });

  const feelsBad = todayCheckin != null
    && (todayCheckin.soreness <= 2 || todayCheckin.sleepQuality <= 2 || todayCheckin.energy <= 2);
  const aiHint = fatigued?.score != null && fatigued.score < 50
    ? `${muscleName(fatigued.muscle)} ещё утомлена (${fatigued.score}). Предлагаю акцент на восстановившиеся группы и лёгкий объём на утомлённые.`
    : feelsBad
    ? 'По нагрузке всё восстановлено, но по самочувствию сегодня клиенту не очень — стоит спросить и не форсировать объём.'
    : 'Большинство групп восстановлено — можно планировать полноценную тренировку.';

  return (
    <>
      <Header back />
      <div className="screen stagger-in">
        {/* Шапка как у клиента в «Я» («Рома»): подпись сверху, крупное имя, справа —
            готовность кольцом. Кольцо и имя перелетают сюда из списка клиентов. */}
        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 'var(--s-3)', margin: '10px 0 var(--s-4)' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <p style={{ margin: '0 0 4px', fontSize: 13.5, color: 'var(--text-mute)', fontWeight: 500 }}>
              {[client.primaryGoal ?? 'цель не задана', levelRu(client.experienceLevel)].join(' · ')}
            </p>
            <h1
              className="display"
              /* overflowWrap — страховка: имя может оказаться длиннее любого расчёта
                 («Константинопольская»), а сломанное слово читается, обрезанное нет. */
              style={{ fontSize: 28, fontWeight: 700, margin: 0, lineHeight: 1.1, overflowWrap: 'anywhere', viewTransitionName: vtName('name', id), width: 'fit-content', maxWidth: '100%' }}
            >
              {client.fullName}
            </h1>
          </div>
          <Ring
            value={avg ?? 0}
            size={64}
            stroke={6}
            color={readinessColor(avg, theme)}
            track="var(--surface-2)"
            style={{ viewTransitionName: vtName('ring', id), flexShrink: 0 }}
          >
            <div style={{ textAlign: 'center' }}>
              <div
                key={avg ?? 'none'}
                className="num"
                style={{ fontSize: 'var(--t-xl)', fontWeight: 800, color: readinessTextColor(avg, theme), animation: 'count-pop .3s ease' }}
              >
                {avg ?? '—'}
              </div>
              <div style={{ fontSize: 9, color: 'var(--text-mute)', marginTop: -2 }}>готов.</div>
            </div>
          </Ring>
        </div>

        {/* Главное действие — как «Тренировка дня» у клиента: следующая тренировка по его
            программе с весами, одна кнопка. Нет программы — совет, что тренировать сегодня. */}
        {next ? (
          <div ref={setHeroEl} style={{ marginBottom: 12 }}>
            <DayHero
              day={next.day}
              dayNumber={next.dayNumber}
              week={next.week}
              phase={next.phase}
              minutes={program?.meta?.minutesPerSession ?? null}
              readiness={null}
              onStart={() => void startNext()}
              onOpen={() => show('program', { clientId: id })}
              note={next.session
                ? `По расписанию — ${fmtSession(next.session.scheduledAt)}.`
                : 'Следующая по порядку — график плавающий.'}
            />
          </div>
        ) : null}

        {/* что тренировать сегодня: по восстановлению и недобору объёма за неделю.
            Это и есть вход в ИИ-генератор. Раньше ниже была ещё карточка-подсказка
            со своей кнопкой «Сгенерировать тренировку» — две кнопки, открывающие
            одно и то же. Теперь карточка — только запасной вариант, когда совета нет. */}
        {!next && <div style={{ marginTop: 12 }}>
          <TodayAdvice
            clientId={id}
            onPick={(splitKey) => show('ai', { clientId: id, focusSplit: splitKey })}
            fallback={
              <Card>
                <div style={{ fontSize: 'var(--t-sm)', lineHeight: 1.5, marginBottom: 'var(--s-3)', color: 'var(--text-dim)' }}>{aiHint}</div>
                <Button variant="surface" full onClick={() => show('ai', { clientId: id })}>
                  <Icon name="sparkles" size={16} />
                  Сгенерировать тренировку
                </Button>
              </Card>
            }
          />
        </div>}

        {/* Быстрые действия — плитки внутри ОДНОЙ поверхности: восемь отдельных
            карточек с тенями превращали экран в мозаику */}
        <ListCard style={{ marginTop: 'var(--s-3)', padding: 'var(--s-1)' }}>
        {/* minmax(0,1fr), а не 1fr: без него колонка не может сжаться уже своего
            содержимого («Программа» как одно неразрывное слово) — на узких экранах
            это раздувало ряд и подписи наезжали друг на друга под overflow:hidden
            карточки (жалоба: «блок программа наехало всё друг на друга») */}
        {/* Было восемь равных плиток — глаз не знал, куда смотреть. Остались те,
            что открывают каждую неделю; редкое (отчёт, своя тренировка) — в «Ещё».
            Плитки «Программа» нет: ниже есть карточка программы, которая ещё и
            показывает, какая она, — две кнопки в одно место только путали. Её
            клетку заняло «Питание»: сетка 3×2 без дырки. */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 2 }}>
          <QuickAction icon="chart" label="Прогресс" onClick={() => show('progress', { clientId: id })} />
          <QuickAction icon="ruler" label="Замеры" onClick={() => show('measure', { clientId: id })} />
          <QuickAction icon="apple" label="Питание" onClick={() => show('nutrition', { clientId: id })} />
          <QuickAction icon="note" label="Заметки" onClick={() => show('notes', { clientId: id })} />
          <QuickAction icon="camera" label="Фото" onClick={() => show('photos', { clientId: id })} />
          <QuickAction icon="more" label="Ещё" onClick={() => setMoreOpen(true)} />
        </div>
        </ListCard>

        <Sheet local open={moreOpen} onClose={() => setMoreOpen(false)} title="Ещё">
          {/* «Пакет и счета» здесь больше нет: то же открывает карточка пакета наверху */}
          <ListCard style={{ background: 'var(--surface-2)' }}>
            <MoreRow first icon="doc" title="Отчёт о прогрессе" hint="карточка для клиента" onClick={() => fromMore(() => show('progressReport', { clientId: id }))} />
            <MoreRow icon="blocks" title="Своя тренировка" hint="собрать с нуля и запустить" onClick={() => fromMore(() => { useBuilder.getState().start({ clientId: id }); show('builder'); })} />
          </ListCard>
        </Sheet>

        {/* training package «осталось N из M» */}
        <Card
          onClick={() => show('package', { clientId: id })}
          style={{
            display: 'flex', alignItems: 'center', gap: 12, marginTop: 12,
            border: pkgLeft != null && pkgLeft <= 2 ? '1px solid var(--fatigued)' : '1px solid var(--line)',
          }}
        >
          <span style={{ color: 'var(--text-dim)', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
            <Icon name="ticket" size={21} />
          </span>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 700, fontSize: 13 }}>
              {activePkg ? `Пакет: осталось ${pkgLeft} из ${activePkg.totalSessions}` : 'Пакет не продан'}
            </div>
            <div style={{ fontSize: 11, color: pkgLeft != null && pkgLeft <= 2 ? 'var(--fatigued)' : 'var(--text-mute)' }}>
              {activePkg
                ? pkgLeft != null && pkgLeft <= 2 ? 'заканчивается — предложите продление' : `куплен ${activePkg.purchasedAt}`
                : 'продайте первый пакет занятий'}
            </div>
          </div>
          <span style={{ color: 'var(--text-mute)', fontWeight: 700 }}>›</span>
        </Card>

        <AnketaCard client={client} onEdit={() => show('edit', { clientId: id })} />

        <div style={{ height: 12 }} />
        {/* recovery card. Своего крупного числа готовности у неё больше нет: то же
            среднее уже стоит кольцом в шапке, а два одинаковых числа на одном
            экране заставляли сверять, какое из них «настоящее». */}
        <Card>
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>Восстановление</div>
            <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>
              {previewDays === 0
                ? recoveryMult > 1.05 ? 'модель усталости · темп ниже среднего'
                  : recoveryMult < 0.95 ? 'модель усталости · темп выше среднего'
                  : 'модель усталости'
                : `прогноз через ${previewDays} дн — без новой нагрузки`}
            </div>
          </div>

          {/* слайдер времени — «покрутить» карту тела вперёд, не трогая реальные данные */}
          <ScrollRow gap={6} fadeTo="var(--surface)" style={{ marginBottom: 12 }}>
            {[0, 1, 2, 3, 5, 7].map((d) => (
              <button
                key={d}
                onClick={() => setPreviewDays(d)}
                style={{
                  flexShrink: 0, minHeight: 30, padding: '6px 12px', borderRadius: 999, fontSize: 12, fontWeight: 700,
                  border: previewDays === d ? '1.5px solid var(--volt)' : '1px solid var(--line)',
                  background: previewDays === d ? 'var(--volt-soft)' : 'var(--surface-2)',
                  color: previewDays === d ? 'var(--volt-text)' : 'var(--text-mute)',
                }}
              >
                {d === 0 ? 'Сегодня' : `+${d} дн`}
              </button>
            ))}
          </ScrollRow>

          <Segmented
            value={recoveryView}
            onChange={setRecoveryView}
            options={[
              { value: 'anatomy', label: 'Анатомия' },
              { value: 'grid', label: 'Сетка зон' },
            ]}
          />

          <div style={{ marginTop: 14 }}>
            {recoveryView === 'anatomy' ? (
              <MuscleMap readiness={previewReadiness} sex={client.sex} theme={theme} />
            ) : (
              <ReadinessGrid readiness={previewReadiness} theme={theme} />
            )}
          </div>
          <ReadinessLegend />
        </Card>

        {/* динамика готовности во времени — снимок после каждой тренировки */}
        {readinessHistory.length >= 2 && (
          <Card style={{ marginTop: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 14, marginBottom: 2 }}>
              <Icon name="chart" size={15} />
              Динамика восстановления
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 10 }}>
              общая готовность тела сразу после тренировок — интенсивная сессия проседает её сильнее
            </div>
            <TrendChart
              points={readinessHistory.map((h) => ({ label: fmtDateShort(h.date), value: h.avg }))}
              unit=""
            />
          </Card>
        )}

        {/* подсказка — какой тип тренировки сегодня даст лучшую нагрузку по восстановлению */}

        {/* самочувствие сегодня — субъективный сигнал от клиента, отдельно от готовности по нагрузке */}
        <CheckInStrip clientId={id} />

        {/* constraints */}
        {constraints.length > 0 && (
          <Card accent="var(--fatigued)" style={{ marginTop: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 13, marginBottom: 6 }}>
              <Icon name="warning" size={14} />
              Ограничения / травмы
            </div>
            {constraints.map((c) => (
              <div key={c.id} style={{ fontSize: 13, color: 'var(--text-dim)' }}>• {c.description}</div>
            ))}
          </Card>
        )}


        {/* текущая программа: видно и тренеру, и клиенту — по чему занимаемся */}
        <Card
          onClick={() => show('program', { clientId: id })}
          className={program ? 'glow-volt' : undefined}
          style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 12, padding: 13 }}
        >
          <span
            style={{
              width: 36, height: 36, borderRadius: 11, display: 'grid', placeItems: 'center',
              background: 'var(--surface-2)', color: 'var(--volt)', flexShrink: 0,
            }}
          >
            <Icon name="calendar" size={18} />
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 14 }}>
              {program ? program.title : 'Программа не выбрана'}
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>
              {program
                ? `${program.weeks.length} нед. · клиент видит её у себя`
                : 'выберите программу — она появится у клиента'}
            </div>
          </div>
          <Icon name="chevron" size={16} color="var(--text-mute)" />
        </Card>

        {/* назначено клиенту: он выполняет сам, тренеру таймер не нужен */}
        {assigned.length > 0 && (
          <>
            <SectionTitle>Назначено клиенту</SectionTitle>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {assigned.map((a) => (
                <Card key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12 }}>
                  <span
                    style={{
                      width: 36, height: 36, borderRadius: 11, display: 'grid', placeItems: 'center',
                      background: 'var(--volt-soft)', color: 'var(--volt-text)', flexShrink: 0,
                    }}
                  >
                    <Icon name="play" size={16} />
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>{a.title}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>
                      {a.exercisesCount} упр. · {a.setsCount} подходов · ждёт клиента
                    </div>
                  </div>
                  <Pill color="var(--volt-text)" bg="var(--volt-soft)">онлайн</Pill>
                </Card>
              ))}
            </div>
          </>
        )}

        {/* recent workouts */}
        <SectionTitle>Последние тренировки</SectionTitle>
        <ListCard>
          {recent.map((w, i) => (
            <ListRow key={w.id} first={i === 0} onClick={() => show('past', { workout: w, clientId: id })}>
              <TechniqueThumb mediaId={null} size={42} />
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 700, fontSize: 14 }}>{w.title}</div>
                <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>
                  {w.setsCount} подходов · {w.tonnage} т
                </div>
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>{w.daysAgo} дн</div>
              <button
                title="Повторить эту тренировку"
                onClick={(e) => { e.stopPropagation(); go(`/clients/${id}/workout?repeat=${w.id}`); }}
                style={{ width: 36, height: 36, borderRadius: 10, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--text-dim)', display: 'grid', placeItems: 'center', flexShrink: 0 }}
              >
                <Icon name="refresh" size={16} />
              </button>
            </ListRow>
          ))}
          {recent.length === 0 && (
            <ListRow first>
              <span style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}>Пока нет тренировок.</span>
            </ListRow>
          )}
        </ListCard>
      </div>

      {/* start CTA (+ optional template start) */}
      <div
        style={{
          position: 'sticky', bottom: 0, padding: 14, background: 'linear-gradient(to top, var(--bg) 70%, transparent)', display: 'flex', gap: 8,
          transform: heroVisible ? 'translateY(110%)' : 'none', opacity: heroVisible ? 0 : 1,
          pointerEvents: heroVisible ? 'none' : undefined, transition: 'transform .25s var(--ease-out), opacity .2s ease',
        }}
      >
        {templates.length > 0 && (
          // Нативный select не умеет держать SVG в свёрнутом виде, поэтому подпись
          // пустая, а иконка лежит сверху — список шаблонов при этом остаётся родным.
          <div style={{ position: 'relative', width: 50, flexShrink: 0 }}>
            <select
              aria-label="Начать из шаблона"
              defaultValue=""
              onChange={(e) => { if (e.target.value) nav(`/clients/${id}/workout?tpl=${e.target.value}`); }}
              style={{
                width: '100%', minHeight: 52, borderRadius: 12, border: '1px solid var(--line)',
                background: 'var(--surface)', color: 'var(--text)', fontSize: 18, textAlign: 'center',
                appearance: 'none', WebkitAppearance: 'none',
              }}
            >
              <option value="" disabled />
              {templates.map((t) => (
                <option key={t.id} value={t.id}>{t.title}</option>
              ))}
            </select>
            <span style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, display: 'grid', placeItems: 'center', pointerEvents: 'none', color: 'var(--text-dim)' }}>
              <Icon name="doc" size={20} />
            </span>
          </div>
        )}
        <Button
          variant="surface"
          onClick={() => show('schedule', { clientId: id })}
          style={{ minHeight: 52, width: 50, padding: 0, flexShrink: 0 }}
        >
          <Icon name="calendar" size={20} />
        </Button>
        <Button
          full
          className="cta-tight"
          style={{ minHeight: 52, fontSize: 15, gap: 7, padding: '0 10px' }}
          // есть программа — та же тренировка, что в большой карточке наверху: две
          // одинаковые кнопки, делающие разное (программа / пустая), путали
          onClick={() => (next ? void startNext() : go(`/clients/${id}/workout`))}
        >
          <Icon name="play" size={15} strokeWidth={2.2} />
          Начать тренировку
        </Button>
      </div>
    </>
  );
}

function ReadinessGrid({ readiness, theme }: { readiness: MuscleReadiness[]; theme: 'dark' | 'light' }) {
  // top muscle groups (exclude sub-groups for a clean grid)
  const top = MUSCLE_GROUPS.filter((m) => m.parentSlug == null);
  const bySlug = new Map(readiness.map((r) => [r.muscle, r]));
  const mult = readiness[0]?.recoveryMultiplier ?? 1;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
      {top.map((m) => {
        const r = bySlug.get(m.slug);
        const score = r?.score ?? null;
        const eta = score != null ? daysUntilReadiness(m.slug, score, 75, mult) : null;
        return (
          <div
            key={m.slug}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '8px 10px',
              borderRadius: 10,
              background: 'var(--surface-2)',
              border: '1px solid var(--line)',
            }}
          >
            <span style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, background: readinessColor(score, theme) }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 12, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.nameRu}</div>
              <div style={{ fontSize: 10, color: 'var(--text-mute)' }}>
                {score == null ? '—' : eta != null && eta > 0 ? `${readinessLabel(score)} · ${fmtRecoveryEta(eta)}` : readinessLabel(score)}
              </div>
            </div>
            <span className="mono" style={{ fontWeight: 700, fontSize: 14, color: readinessTextColor(score, theme) }}>
              {score ?? '—'}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function MoreRow({ icon, title, hint, onClick, first }: { icon: IconName; title: string; hint: string; onClick: () => void; first?: boolean }) {
  return (
    <ListRow first={first} onClick={onClick}>
      <span
        style={{
          width: 34, height: 34, borderRadius: 11, flexShrink: 0, display: 'grid', placeItems: 'center',
          background: 'var(--surface)', color: 'var(--volt-text)',
        }}
      >
        <Icon name={icon} size={18} />
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>{title}</div>
        <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 1 }}>{hint}</div>
      </div>
      <Icon name="chevron" size={16} color="var(--text-mute)" />
    </ListRow>
  );
}

function QuickAction({ icon, label, onClick }: { icon: IconName; label: string; onClick: () => void }) {
  return (
    <button
      onClick={() => { haptics.selection(); onClick(); }}
      style={{
        // minWidth: 0 — без него кнопка держит ширину своего содержимого и
        // не сжимается вместе с колонкой grid'а на узких экранах (та же ловушка,
        // что с полем ввода: см. HANDOFF)
        flex: 1,
        minWidth: 0,
        padding: '14px 2px 12px',
        // плитка внутри общей поверхности: своей рамки и тени у неё нет,
        // иначе восемь действий превращаются в восемь отдельных карточек
        background: 'transparent',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 7,
        transition: 'transform .1s ease',
      }}
      onPointerDown={(e) => (e.currentTarget.style.transform = 'scale(0.96)')}
      onPointerUp={(e) => (e.currentTarget.style.transform = 'scale(1)')}
      onPointerLeave={(e) => (e.currentTarget.style.transform = 'scale(1)')}
    >
      <span
        style={{
          width: 34, height: 34, borderRadius: 11, display: 'grid', placeItems: 'center',
          background: 'var(--surface-2)', color: 'var(--volt-text)',
        }}
      >
        <Icon name={icon} size={18} />
      </span>
      <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-dim)', overflowWrap: 'anywhere' }}>{label}</span>
    </button>
  );
}

function muscleName(slug: string): string {
  return MUSCLE_GROUPS.find((m) => m.slug === slug)?.nameRu ?? slug;
}
/** «сегодня в 18:00» / «чт, 2 окт, 18:00» — когда следующая запись по программе. */
function fmtSession(iso: string): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === new Date().toDateString()) return `сегодня в ${time}`;
  return `${d.toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'short' })}, ${time}`;
}

function levelRu(l: string | null): string {
  return l === 'beginner' ? 'Новичок' : l === 'advanced' ? 'Продвинутый' : l === 'intermediate' ? 'Средний' : '—';
}

/** Компактная лента: то, что клиент сегодня отметил о своём самочувствии (сон/боль/энергия). */
function CheckInStrip({ clientId }: { clientId: string }) {
  const { data } = useQuery({ queryKey: ['checkin-today', clientId], queryFn: () => api.getTodayCheckIn(clientId) });
  if (!data) return null;
  const rows: { label: string; value: number }[] = [
    { label: 'сон', value: data.sleepQuality },
    { label: 'мышцы', value: data.soreness },
    { label: 'энергия', value: data.energy },
  ];
  const low = rows.filter((r) => r.value <= 2);
  return (
    <Card style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 10 }}>
      <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-mute)', flexShrink: 0 }}>Сегодня:</span>
      <div style={{ display: 'flex', gap: 10, flex: 1 }}>
        {rows.map((r) => (
          <span
            key={r.label}
            style={{ display: 'inline-flex', alignItems: 'baseline', gap: 4, fontSize: 12, color: r.value <= 2 ? 'var(--fatigued)' : 'var(--text-dim)' }}
          >
            {r.label}
            <b className="mono" style={{ fontWeight: 800 }}>{r.value}</b>
          </span>
        ))}
      </div>
      {low.length > 0 && <Pill color="var(--fatigued)" bg="var(--surface-2)">обратите внимание</Pill>}
    </Card>
  );
}
