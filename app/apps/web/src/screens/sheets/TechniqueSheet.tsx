import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useOverlay } from '../../store/ui.js';
import { useApp } from '../../store/app.js';
import { api } from '../../api/index.js';
import type { Exercise, WorkoutExercise } from '@fit/shared';
import { fmtSeconds, isTimedExercise } from '@fit/shared';
import { resolveMuscleSplit, MUSCLE_GROUPS } from '@fit/shared/data';
import { frameUrls, videoUrl, mediaKind, videoTechniqueUrl, mediaCredit } from '../../lib/media.js';
import { xdbGifUrl, xdbEnabled, retryGif, XRAY_FILTER, XRAY_GROUND, XRAY_BLEND } from '../../lib/exerciseArt.js';
import { Sheet, Card, Button, Pill, Skeleton } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';
import { toInformal } from '@fit/domain';

/** A6 — Техника. Эталонный GIF + история клиента по упражнению. */
export function TechniqueSheet() {
  const isClientRole = useApp((st) => st.session?.role === 'client');
  // права — по роли в сессии (занимающийся сам формально владелец и видео грузит),
  // а тексты — по тому, чьими глазами смотрят: клиенту и себе-тренеру на «ты»
  const forClient = useApp((st) => st.viewRole === 'client');
  // клиенту — на «ты», как всё приложение: тексты каталога написаны на «вы» (разбор 12.10.2026)
  const say = (t: string) => (forClient ? toInformal(t) : t);
  const { ctx, close, show } = useOverlay();
  const toast = useApp((s) => s.toast);
  const clientId = typeof ctx.clientId === 'string' ? ctx.clientId : null;
  const [imgFailed, setImgFailed] = useState(false);

  /**
   * Лист открывают из двух мест с РАЗНЫМИ объектами: из каталога приходит Exercise
   * (nameRu, techniqueRu), а из тренировки — WorkoutExercise (name, exerciseId).
   * Раньше лист ждал только каталожный — из тренировки в заголовке было «undefined»,
   * а техника и история тянулись по id строки тренировки, а не упражнения.
   */
  const raw = (ctx.exercise ?? null) as (Exercise & Partial<WorkoutExercise>) | (WorkoutExercise & Partial<Exercise>) | null;
  const exerciseId = raw ? ((raw as WorkoutExercise).exerciseId ?? (raw as Exercise).id) : null;
  // из каталога техника не приходит (список лёгкий) — её тоже дотягиваем по id
  const partial = !!raw && (!(raw as Exercise).nameRu || ((raw as Exercise).techniqueRu === undefined && (raw as Exercise).techniqueJson === undefined));
  // из тренировки пришли неполные данные — дотягиваем карточку каталога
  const { data: full } = useQuery({
    queryKey: ['exercise', exerciseId],
    queryFn: () => api.getExercise(exerciseId!),
    enabled: partial && !!exerciseId,
  });
  const exercise: Exercise | null = raw
    ? (full ?? ({
        ...(raw as Exercise),
        id: exerciseId ?? '',
        nameRu: (raw as Exercise).nameRu ?? (raw as WorkoutExercise).name,
        techniqueRu: (raw as Exercise).techniqueRu ?? null,
      } as Exercise))
    : null;
  // планка и другие на время: в истории в reps лежат секунды
  const timed = isTimedExercise(exercise?.nameRu, exercise?.nameEn);

  const { data: history } = useQuery({
    queryKey: ['exHistory', exercise?.id, clientId],
    queryFn: () => api.getExerciseHistory(exercise!.id, clientId!),
    enabled: exercise != null && clientId != null,
  });
  const { data: customVideo } = useQuery({
    queryKey: ['exVideo', exercise?.id],
    queryFn: () => api.getExerciseVideo(exercise!.id),
    enabled: exercise != null,
  });

  if (!exercise) {
    return (
      <Sheet open onClose={close} title="Техника">
        <div style={{ fontSize: 14, color: 'var(--text-mute)' }}>Упражнение не выбрано.</div>
      </Sheet>
    );
  }

  // видео (своя съёмка / ИИ-генерация из своего бакета) в приоритете над PD-кадрами
  const heroVideoSrc = mediaKind(exercise.mediaId) === 'video' ? videoTechniqueUrl(exercise.mediaId) : null;
  // анимация ExerciseDB — когда подключена (lib/exerciseArt.ts); из тренировки приходит
  // упражнение тренировки — id каталога у него в exerciseId
  const gif = heroVideoSrc ? null : xdbGifUrl(exercise.mediaId, (exercise as { exerciseId?: string }).exerciseId ?? exercise.id);
  // только «негатив»: без анимации — без картинки, фото и рисунки рядом с ней не показываем
  const urls = heroVideoSrc ? [] : gif ? [gif] : xdbEnabled() ? [] : frameUrls(exercise.mediaId);
  const showGif = urls.length > 0 && !imgFailed;
  const showVideo = !!heroVideoSrc && !imgFailed;

  return (
    <Sheet open onClose={close} title={exercise.nameRu}>
      {/* media: видео из своего бакета, иначе два кадра техники (старт/финиш) */}
      {showVideo ? (
        <TechniqueHeroVideo src={heroVideoSrc!} onFail={() => setImgFailed(true)} />
      ) : showGif ? (
        <TechniqueHero urls={urls} alt={exercise.nameRu} drawing={!gif && mediaKind(exercise.mediaId) === 'drawing'} xdb={!!gif} credit={gif ? null : mediaCredit(exercise.mediaId)} onFail={() => setImgFailed(true)} />
      ) : (
        <Card style={{ textAlign: 'center', padding: 24 }}>
          <div style={{ display: 'grid', placeItems: 'center', color: 'var(--text-mute)', opacity: 0.6 }}>
            <Icon name="video" size={34} />
          </div>
          <div style={{ fontWeight: 600, fontSize: 14, marginTop: 8 }}>Анимация недоступна</div>
          {/* клиенту тренера грузить своё видео нечем — звать его «ниже» было бы обманом */}
          {!isClientRole && (
            <div style={{ fontSize: 13, color: 'var(--text-mute)', marginTop: 4 }}>
              {forClient ? 'Загрузи своё видео техники ниже.' : 'Загрузите своё видео техники ниже.'}
            </div>
          )}
        </Card>
      )}

      {/* честная разбивка нагрузки: жим лёжа — не только грудь */}
      <MuscleLoadCard exercise={exercise} />

      {/* моё видео техники (загруженное тренером) */}
      {/* клиенту — только посмотреть видео тренера, если оно есть; менять его может только тренер */}
      {(!isClientRole || customVideo?.fileId) && (
        <CoachVideo exerciseId={exercise.id} fileId={customVideo?.fileId ?? null} readOnly={isClientRole} forClient={forClient} />
      )}

      {/* русская техника выполнения (из каталога): нумерованные шаги — где есть
          структура (techniqueJson), иначе легаси-текст-полотно как раньше */}
      {exercise.techniqueJson ? (
        <Card style={{ marginTop: 10, padding: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 650, fontSize: 14, marginBottom: 8 }}>
            <Icon name="book" size={15} />
            Как выполнять
          </div>
          <ol style={{ margin: 0, padding: '0 0 0 18px', display: 'flex', flexDirection: 'column', gap: 6 }}>
            {exercise.techniqueJson.steps.map((step, i) => (
              <li key={i} style={{ fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.5 }}>{say(step)}</li>
            ))}
          </ol>
          {exercise.techniqueJson.mistakes && exercise.techniqueJson.mistakes.length > 0 && (
            <div style={{ marginTop: 12 }}>
              <div style={{ fontSize: 13, fontWeight: 650, color: 'var(--fatigued)', marginBottom: 5 }}>Частые ошибки</div>
              <ul style={{ margin: 0, padding: '0 0 0 18px', display: 'flex', flexDirection: 'column', gap: 4 }}>
                {exercise.techniqueJson.mistakes.map((m, i) => (
                  <li key={i} style={{ fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.5 }}>{say(m)}</li>
                ))}
              </ul>
            </div>
          )}
          {exercise.techniqueJson.tips && exercise.techniqueJson.tips.length > 0 && (
            <div style={{ marginTop: 10, display: 'flex', gap: 6, alignItems: 'flex-start' }}>
              <Icon name="sparkles" size={14} strokeWidth={1.9} style={{ color: 'var(--text-dim)', marginTop: 1, flexShrink: 0 }} />
              <span style={{ fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.5 }}>{say(exercise.techniqueJson.tips.join(' '))}</span>
            </div>
          )}
        </Card>
      ) : exercise.techniqueRu && (
        <Card style={{ marginTop: 10, padding: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 650, fontSize: 14, marginBottom: 6 }}>
                <Icon name="book" size={15} />
                Как выполнять
              </div>
          <div style={{ fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.55 }}>{say(exercise.techniqueRu)}</div>
        </Card>
      )}

      {/* история по упражнению: тренеру — клиента, клиенту и себе-тренеру — своя */}
      {clientId && (
        <>
          {/* страница упражнения (таск 08): график, рекорды и вся история одним экраном */}
          <Button full variant="surface" style={{ marginTop: 14 }} onClick={() => show('exercise-stats', { clientId, exerciseId: exercise.id, name: exercise.nameRu })}>
            <Icon name="chart" size={16} />
            {forClient ? 'Вся моя статистика' : 'Вся статистика клиента'}
          </Button>
          <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-dim)', margin: '18px 2px 8px' }}>
            {forClient ? 'Моя история' : 'История клиента'}
          </div>
          {history == null ? (
            <div style={{ display: 'grid', gap: 6 }} aria-busy="true"><Skeleton height={14} width="70%" /><Skeleton height={14} width="55%" /></div>
          ) : history.lastPerformances.length === 0 ? (
            <div style={{ fontSize: 14, color: 'var(--text-mute)' }}>Пока нет записей по этому упражнению.</div>
          ) : (
            <Card>
              {/* максимум на раз — только у упражнений с весом: у подтягиваний своим весом его нет */}
              {history.bestE1rm != null && (
                <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 10 }}>
                  <span style={{ fontSize: 13, color: 'var(--text-mute)' }}>Максимум на раз — по лучшему подходу</span>
                  <span className="mono display" style={{ fontSize: 22, fontWeight: 650, color: 'var(--text)' }}>
                    {`${String(history.bestE1rm).replace('.', ',')} кг`}
                  </span>
                </div>
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {history.lastPerformances.map((p, i) => (
                  <div
                    key={`${p.date}_${i}`}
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
                    <span style={{ fontSize: 12, color: 'var(--text-mute)', minWidth: 78 }}>{p.date}</span>
                    <span className="mono" style={{ flex: 1, fontWeight: 600, fontSize: 14 }}>
                      {/* планка — секунды, без веса — повторы, а не «0 × 12» */}
                      {timed ? (p.weight > 0 ? `${String(p.weight).replace('.', ',')} кг · ${fmtSeconds(p.reps)}` : fmtSeconds(p.reps))
                        : p.weight > 0 ? `${String(p.weight).replace('.', ',')} × ${p.reps}` : `${p.reps} повт.`}
                    </span>
                    {p.e1rm > 0 && <Pill bg="var(--surface)" color="var(--text-dim)">{forClient ? `около ${String(p.e1rm).replace('.', ',')} кг на раз` : `≈ ${p.e1rm} на раз`}</Pill>}
                  </div>
                ))}
              </div>
            </Card>
          )}
        </>
      )}
    </Sheet>
  );
}

/**
 * «Кто работает»: жим лёжа — это не только грудь, ещё трицепс и передняя дельта,
 * просто в разной мере. Раньше карточка упражнения показывала только первичную
 * мышцу — тренеру было не видно, что на самом деле забивает подход.
 */
function MuscleLoadCard({ exercise }: { exercise: Exercise }) {
  // из тренировки сюда приходит упражнение тренировки, без списков мышц — без
  // этой страховки шторка техники роняла всё приложение
  const split = resolveMuscleSplit(exercise.nameEn ?? exercise.nameRu ?? '', exercise.primaryMuscles ?? [], exercise.secondaryMuscles ?? []);
  const entries = Object.entries(split).sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) return null;
  return (
    <Card style={{ marginTop: 10, padding: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 650, fontSize: 14, marginBottom: 8 }}>
        <Icon name="target" size={15} />
        Кто работает
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {entries.map(([slug, share]) => (
          <div key={slug} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 14, color: 'var(--text-dim)', minWidth: 108 }}>
              {MUSCLE_GROUPS.find((m) => m.slug === slug)?.nameRu ?? slug}
            </span>
            <span style={{ flex: 1, height: 6, borderRadius: 3, background: 'var(--surface-2)', overflow: 'hidden' }}>
              <span style={{ display: 'block', height: '100%', width: `${Math.round(share * 100)}%`, background: 'var(--text)' }} />
            </span>
            <span className="mono" style={{ fontSize: 13, color: 'var(--text-mute)', minWidth: 32, textAlign: 'right' }}>
              {Math.round(share * 100)}%
            </span>
          </div>
        ))}
      </div>
    </Card>
  );
}

/** Крупное превью техники: одна анимированная гифка (12 кадров) — или, для
 *  легаси-данных, чередование двух кадров старт/финиш. */
function TechniqueHero({ urls, alt, drawing, xdb = false, credit, onFail }: {
  urls: string[];
  alt: string;
  drawing: boolean;
  /** анимация ExerciseDB: всегда «негативом» */
  xdb?: boolean;
  credit: { text: string; href: string } | null;
  onFail: () => void;
}) {
  const xray = xdb;
  const isGif = urls.length === 1; // g:<id> → одна гифка, сама анимируется
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    if (urls.length < 2) return;
    const t = setInterval(() => setFrame((f) => (f === 0 ? 1 : 0)), 1300);
    return () => clearInterval(t);
  }, [urls.length]);
  return (
    <div>
      <div
        style={{
          position: 'relative', width: '100%', height: 280, borderRadius: 16, border: '1px solid var(--line)', overflow: 'hidden',
          // рисунок — линиями прямо на фоне темы; фото — на белом, как снято
          background: xray ? XRAY_GROUND : drawing ? 'radial-gradient(120% 90% at 50% 20%, var(--raised), var(--surface-2))' : '#fff',
        }}
      >
        {urls.map((u, i) => (
          <img
            key={u}
            src={u}
            alt={alt}
            onError={(e) => { if (i === 0 && !retryGif(e.currentTarget)) onFail(); }}
            className={drawing ? 'ek-art frame-fade' : 'frame-fade'}
            style={{
              position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, width: '100%', height: '100%', boxSizing: 'border-box',
              padding: drawing ? '6%' : 0, objectFit: 'contain',
              opacity: isGif || frame === i ? 1 : 0,
              filter: xray ? XRAY_FILTER : undefined,
              mixBlendMode: xray ? XRAY_BLEND : undefined,
            }}
          />
        ))}
        {!isGif && (
          <span
            style={{
              position: 'absolute', right: 10, bottom: 8, fontSize: 'var(--t-xs)', fontWeight: 600, letterSpacing: 0.3,
              // поверх светлой картинки упражнения в любой теме — серым туши светлой темы
              color: drawing ? 'var(--text-mute)' : '#626466',
            }}
          >
            {drawing ? (frame === 0 ? 'исходное' : 'усилие') : (frame === 0 ? 'старт' : 'финиш')}
          </span>
        )}
      </div>
      {credit && (
        <a
          href={credit.href}
          target="_blank"
          rel="noreferrer"
          style={{ display: 'block', fontSize: 'var(--t-xs)', color: 'var(--text-mute)', margin: '6px 4px 0', textDecoration: 'none' }}
        >
          {credit.text}
        </a>
      )}
    </div>
  );
}

/** Эталонное видео техники из своего бакета (Ф4.3): петля, беззвучно. */
function TechniqueHeroVideo({ src, onFail }: { src: string; onFail: () => void }) {
  return (
    <div style={{ position: 'relative', width: '100%', height: 280, borderRadius: 16, border: '1px solid var(--line)', background: '#000', overflow: 'hidden' }}>
      <video
        src={src}
        muted
        loop
        playsInline
        autoPlay
        preload="metadata"
        onError={onFail}
        style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, width: '100%', height: '100%', objectFit: 'contain' }}
      />
    </div>
  );
}

/** Кастомное видео техники тренера: показ + загрузка/замена/удаление (хранится в Telegram). */
function CoachVideo({ exerciseId, fileId, readOnly = false, forClient = false }: { exerciseId: string; fileId: string | null; readOnly?: boolean; forClient?: boolean }) {
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) { toast(forClient ? 'Видео больше 20 МБ — сними короче' : 'Видео больше 20 МБ — снимите короче'); return; }
    setBusy(true);
    try {
      await api.uploadExerciseVideo(exerciseId, file);
      await qc.invalidateQueries({ queryKey: ['exVideo', exerciseId] });
      toast('Видео загружено ✓');
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      toast(code === 'FILE_TOO_LARGE' ? 'Видео больше 20 МБ' : code === 'NO_TELEGRAM' ? 'Нужен вход через Telegram' : 'Не удалось загрузить видео');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await api.deleteExerciseVideo(exerciseId);
      await qc.invalidateQueries({ queryKey: ['exVideo', exerciseId] });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card style={{ marginTop: 10, padding: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 650, fontSize: 14, marginBottom: 8 }}>
            <Icon name="video" size={15} />
            {readOnly ? 'Видео тренера' : 'Моё видео техники'}
          </div>
      {fileId ? (
        <>
          <video
            key={fileId}
            src={videoUrl(fileId)}
            controls
            playsInline
            style={{ width: '100%', borderRadius: 12, background: '#000', maxHeight: 320, display: 'block' }}
          />
          {!readOnly && <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <Button variant="surface" full disabled={busy} onClick={() => inputRef.current?.click()}>
              {busy ? '…' : 'Заменить'}
            </Button>
            <Button variant="surface" full disabled={busy} onClick={remove} style={{ color: 'var(--fatigued)' }}>
              <Icon name="trash" size={15} />
              Удалить
            </Button>
          </div>}
        </>
      ) : (
        <>
          <div style={{ fontSize: 13, color: 'var(--text-mute)', marginBottom: 10, lineHeight: 1.5 }}>
            {forClient
              ? 'Сними короткое видео (до 20 сек) с правильной техникой — оно будет показываться на этом упражнении.'
              : 'Снимите короткое видео (до 20 сек) с правильной техникой — оно будет показываться на этом упражнении.'}
          </div>
          <Button full disabled={busy} onClick={() => inputRef.current?.click()}>
            {busy ? 'Загружаю…' : (
                <>
                  <Icon name="plus" size={15} strokeWidth={2.2} />
                  Загрузить видео
                </>
              )}
          </Button>
        </>
      )}
      <input ref={inputRef} type="file" accept="video/*" capture="environment" onChange={onPick} style={{ display: 'none' }} />
    </Card>
  );
}
