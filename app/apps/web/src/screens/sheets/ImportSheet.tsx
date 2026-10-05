import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ImportParseResult, ProgramDraft, ImportProgramRequest, ImportHistoryRequest } from '@fit/shared';
import { pluralRu, historyToProgram, type TrainingLevel } from '@fit/domain';
import { api } from '../../api/index.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { errorText } from '../../lib/errors.js';
import { fileToImportText } from '../../lib/xlsx.js';
import { compressImage } from '../../lib/image.js';
import { haptics } from '../../platform/telegram.js';
import { Sheet, Button, Segmented, Card, TextArea, TextField } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';
import { TechniqueThumb } from '../../components/TechniqueThumb.js';
import { ProgramPreview, ChoiceList } from './AiGeneratorSheet.js';

/**
 * «Перенести тренировки» — из заметок, дневника, Excel и Google Таблиц, выгрузок
 * Strong и Hevy или по фото (просьба владельца: «раньше пользовался дневником… или
 * было в эксель таблице, или в другом приложении — надо дать перенести сюда»).
 *
 * Источник → «Разобрать» → проверка: что нашли в базе (неуверенное — с вариантами,
 * не найденное — выбрать или убрать) → программа (как в источнике или с прогрессией,
 * дальше обычный предпросмотр с таблицей недель) или история (тренировки по датам —
 * прогресс, рекорды и веса будущих программ сразу учитывают прошлое).
 */
type Source = 'text' | 'file' | 'photo';
type Pick = { exerciseId: string; name: string; mediaId: string | null } | null;

const EXAMPLE = `День 1 — ноги
Присед 4х8 50 кг
Румынская тяга 3х10 40 кг

День 2 — верх
Жим гантелей лёжа 3х10 12 кг
Тяга верхнего блока 3х12`;

const fmtKg = (n: number) => String(n).replace('.', ',');
const fmtDate = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;

function schemeText(e: { sets: number; repsMin: number | null; repsMax: number | null; weightKg: number | null; seconds: number | null }): string {
  const reps = e.seconds ? `${e.seconds} с` : e.repsMin != null && e.repsMax != null && e.repsMin !== e.repsMax ? `${e.repsMin}–${e.repsMax}` : String(e.repsMax ?? e.repsMin ?? '?');
  return `${e.sets}×${reps}${e.weightKg ? ` · ${fmtKg(e.weightKg)} кг` : ''}`;
}

export function ImportSheet() {
  const { ctx, close, show } = useOverlay();
  const clientId = ctx.clientId as string;
  // программу переносит тренер или занимающийся сам; клиент тренера — только свою историю
  const canProgram = ctx.canProgram !== false;
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();
  const { data: client } = useQuery({ queryKey: ['client', clientId], queryFn: () => api.getClient(clientId), enabled: Boolean(clientId) });
  const level = ((client?.experienceLevel as TrainingLevel | null | undefined) ?? 'intermediate') as TrainingLevel;

  const [source, setSource] = useState<Source>('text');
  const [text, setText] = useState('');
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportParseResult | null>(null);
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const [fixing, setFixing] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [mode, setMode] = useState<'as_is' | 'progressive'>('as_is');
  const [weeks, setWeeks] = useState(4);
  const [draft, setDraft] = useState<ProgramDraft | null>(null);
  /** программа сделана из дневника: какие даты взяли и сам дневник — вернуться к нему */
  const [fromDiary, setFromDiary] = useState<{ from: string | null; to: string | null; diary: ImportParseResult } | null>(null);
  const [historySaved, setHistorySaved] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url); }, [photo]);

  const parsed = result?.parsed;
  /** что стоит за названием из источника: выбор человека или сопоставление сервера */
  const resolve = (raw: string): Pick | undefined => {
    if (raw in picks) return picks[raw];
    const m = result?.matches[raw];
    return m?.exerciseId ? { exerciseId: m.exerciseId, name: m.name ?? raw, mediaId: m.mediaId } : undefined;
  };
  const names = useMemo(() => {
    const set = new Map<string, number>();
    // у дневника те же тренировки есть и как дни — считаем по одному списку, иначе «4 раза» вместо 2
    const groups = parsed?.kind === 'history' ? parsed.workouts : parsed?.days ?? [];
    for (const g of groups) for (const e of g.exercises) set.set(e.name, (set.get(e.name) ?? 0) + 1);
    return [...set.entries()];
  }, [parsed]);
  const unresolved = names.filter(([n]) => resolve(n) === undefined).length;

  const input = source === 'text' ? text.trim() : source === 'file' ? file?.text.trim() ?? '' : '';
  const ready = source === 'photo' ? Boolean(photo) : input.length > 0;

  async function pickFile(f: File | undefined) {
    if (!f) return;
    try {
      const t = await fileToImportText(f);
      if (!t.trim()) { toast('Файл пустой'); return; }
      setFile({ name: f.name, text: t.slice(0, 400_000) });
    } catch (e) {
      toast(errorText(e, 'Не удалось прочитать файл — сохраните его как .xlsx или CSV'));
    }
  }
  async function pickPhoto(f: File | undefined) {
    if (!f) return;
    // мелкий почерк должен читаться — 2000 px по длинной стороне, а не 1280, как у еды
    const blob = await compressImage(f, 2000, 0.85).catch(() => f);
    if (photo) URL.revokeObjectURL(photo.url);
    setPhoto({ blob, url: URL.createObjectURL(blob) });
  }

  async function parse() {
    if (!ready || busy) return;
    setBusy(true);
    try {
      const r = source === 'photo' ? await api.importParseImage(clientId, photo!.blob) : await api.importParse(clientId, input);
      if (!r.parsed.days.some((d) => d.exercises.length) && !r.parsed.workouts.some((w) => w.exercises.length)) {
        toast('Не нашли упражнений — проверьте текст: «Присед 3х10 60 кг» по строке');
        return;
      }
      haptics.success();
      setResult(r);
      setFromDiary(null);
      setHistorySaved(false);
      setPicks({});
      setTitle(r.parsed.title ?? '');
      const srcWeeks = new Set(r.parsed.days.map((d) => d.week ?? 1)).size;
      setMode('as_is');
      setWeeks(Math.max(4, srcWeeks));
    } catch (e) {
      toast(errorText(e, 'Не удалось разобрать — попробуйте ещё раз'));
    } finally {
      setBusy(false);
    }
  }

  /** дневник → программа: последний круг тренировок становится днями (domain historyToProgram) */
  function diaryToProgram() {
    if (!result || !parsed) return;
    const prog = historyToProgram(parsed);
    if (!prog.days.length) { toast('Нет тренировок с упражнениями'); return; }
    haptics.selection();
    const dates = parsed.workouts.map((w) => w.date).filter((d): d is string => Boolean(d)).sort().slice(-prog.days.length);
    setFromDiary({ from: dates[0] ?? null, to: dates[dates.length - 1] ?? null, diary: result });
    setResult({ ...result, parsed: prog });
    setTitle(prog.title ?? '');
    setMode('as_is');
    setWeeks(4);
  }

  async function buildProgram() {
    if (!parsed || busy) return;
    const days: ImportProgramRequest['days'] = parsed.days.map((d) => ({
      title: d.title.slice(0, 80) || 'День',
      week: d.week,
      exercises: d.exercises.flatMap((e) => {
        const p = resolve(e.name);
        if (!p) return [];
        return [{
          exerciseId: p.exerciseId,
          sets: Math.max(1, Math.min(12, Math.round(e.sets) || 3)),
          repsMin: e.repsMin != null ? Math.max(1, Math.min(100, Math.round(e.repsMin))) : null,
          repsMax: e.repsMax != null ? Math.max(1, Math.min(100, Math.round(e.repsMax))) : null,
          weightKg: e.weightKg != null && e.weightKg > 0 ? Math.min(1000, e.weightKg) : null,
          seconds: e.seconds != null && e.seconds > 0 ? Math.min(3600, Math.round(e.seconds)) : null,
          restSeconds: e.restSeconds != null && e.restSeconds >= 15 ? Math.min(900, Math.round(e.restSeconds)) : null,
          note: e.note?.slice(0, 300) ?? null,
        }];
      }),
    })).filter((d) => d.exercises.length);
    if (!days.length) { toast('Нет ни одного упражнения из базы — выберите их в списке'); return; }
    setBusy(true);
    try {
      const d = await api.importProgram(clientId, { title: title.trim() || null, weeks, mode, days });
      setDraft(d);
    } catch (e) {
      toast(errorText(e, 'Не удалось собрать программу'));
    } finally {
      setBusy(false);
    }
  }

  async function saveProgram() {
    if (!draft || busy) return;
    setBusy(true);
    try {
      await api.saveProgram(clientId, draft);
      await Promise.all([qc.invalidateQueries({ queryKey: ['program', clientId] }), qc.invalidateQueries({ queryKey: ['schedule'] })]);
      toast(`Программа на ${pluralRu(draft.weeks.length, 'неделю', 'недели', 'недель')} сохранена ✓`);
      show('program', { clientId });
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить программу'));
    } finally {
      setBusy(false);
    }
  }

  async function saveHistory() {
    if (!parsed || busy) return;
    const workouts: ImportHistoryRequest['workouts'] = parsed.workouts.map((w) => ({
      date: w.date && /^\d{4}-\d{2}-\d{2}$/.test(w.date) ? w.date : null,
      title: (w.title || 'Тренировка').slice(0, 80),
      exercises: w.exercises.flatMap((e) => {
        const p = resolve(e.name);
        const sets = e.sets.filter((s) => (s.reps ?? 0) > 0 || (s.seconds ?? 0) > 0).slice(0, 30).map((s) => ({
          weightKg: s.weightKg != null && s.weightKg >= 0 ? Math.min(1000, s.weightKg) : null,
          reps: s.reps != null ? Math.max(0, Math.min(300, Math.round(s.reps))) : null,
          seconds: s.seconds != null ? Math.max(0, Math.min(3600, Math.round(s.seconds))) : null,
        }));
        return p && sets.length ? [{ exerciseId: p.exerciseId, sets }] : [];
      }).slice(0, 30),
    })).filter((w) => w.exercises.length);
    if (!workouts.length) { toast('Нет ни одной тренировки с упражнениями из базы'); return; }
    setBusy(true);
    try {
      const r = await api.importHistory(clientId, { workouts: workouts.slice(0, 500) });
      // прогресс, рекорды, календарь, силовые — всё считается по истории
      await qc.invalidateQueries();
      toast(r.created
        ? `В историю — ${pluralRu(r.created, 'тренировка', 'тренировки', 'тренировок')}${r.from && r.to ? ` (${fmtDate(r.from)} — ${fmtDate(r.to)})` : ''} ✓`
        : 'Эти тренировки уже в истории');
      // тренер или занимающийся сам может сразу сделать из дневника и программу
      if (canProgram) setHistorySaved(true);
      else close();
    } catch (e) {
      toast(errorText(e, 'Не удалось добавить в историю'));
    } finally {
      setBusy(false);
    }
  }

  /* ------------------------------- экраны ------------------------------- */

  if (draft) {
    return (
      <Sheet open onClose={close} title="Своя программа">
        <ProgramPreview draft={draft} level={level} />
        <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
          <Button variant="surface" onClick={() => setDraft(null)} disabled={busy} style={{ flexShrink: 0 }}>
            <Icon name="edit" size={15} />
            Назад
          </Button>
          <Button full onClick={saveProgram} disabled={busy}>
            {busy ? '…' : (<><Icon name="check" size={16} strokeWidth={2.4} />Сохранить программу</>)}
          </Button>
        </div>
      </Sheet>
    );
  }

  if (parsed) {
    const history = parsed.kind === 'history';
    const dates = parsed.workouts.map((w) => w.date).filter((d): d is string => Boolean(d)).sort();
    return (
      <Sheet open onClose={close} title={history ? 'Проверьте историю' : 'Проверьте программу'}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-dim)', lineHeight: 1.45 }}>
            {history
              ? `Похоже на дневник: ${pluralRu(parsed.workouts.length, 'тренировка', 'тренировки', 'тренировок')}${dates.length ? ` с ${fmtDate(dates[0]!)} по ${fmtDate(dates[dates.length - 1]!)}` : ''}. Добавим их в историю — прогресс и рекорды учтут прошлое.`
              : fromDiary
                ? `Программа из дневника: ${pluralRu(parsed.days.length, 'день', 'дня', 'дней')} — последний круг тренировок${fromDiary.from && fromDiary.to ? ` (${fmtDate(fromDiary.from)} — ${fmtDate(fromDiary.to)})` : ''}. Веса — лучшие рабочие; нажмите на упражнение, чтобы заменить его или убрать.`
                : `Похоже на программу: ${pluralRu(parsed.days.length, 'день', 'дня', 'дней')}. Нажмите на упражнение, чтобы заменить его или убрать.`}
            {result?.via === 'rules' && ' Разобрано без ИИ — проверьте внимательно.'}
          </div>
          {parsed.warnings.length > 0 && (
            <Card style={{ padding: 10 }}>
              {parsed.warnings.slice(0, 4).map((w) => (
                <div key={w} style={{ display: 'flex', gap: 6, fontSize: 12, color: 'var(--text-dim)', lineHeight: 1.45 }}>
                  <Icon name="warning" size={13} style={{ color: 'var(--partial)', flexShrink: 0, marginTop: 2 }} />
                  <span>{w}</span>
                </div>
              ))}
            </Card>
          )}

          {!history && (
            <>
              {!canProgram && (
                <Card style={{ padding: 10, fontSize: 'var(--t-sm)', color: 'var(--text-dim)', lineHeight: 1.45 }}>
                  Программу составляет тренер — перешлите ему эти записи. Сюда можно перенести дневник с датами: он станет историей тренировок.
                </Card>
              )}
              <TextField value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Название программы" maxLength={60} aria-label="Название программы" />
              {parsed.days.map((d, di) => (
                <Card key={`${d.title}-${di}`} style={{ padding: 12 }}>
                  <div style={{ fontWeight: 800, fontSize: 'var(--t-sm)', marginBottom: 6 }}>
                    {d.week ? <span style={{ color: 'var(--text-mute)', fontWeight: 700 }}>Неделя {d.week} · </span> : null}{d.title}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {d.exercises.map((e, ei) => (
                      <ExerciseRow key={`${e.name}-${ei}`} raw={e.name} pick={resolve(e.name)} detail={schemeText(e)} confidence={result?.matches[e.name]?.confidence ?? 0} onFix={() => setFixing(e.name)} />
                    ))}
                  </div>
                </Card>
              ))}
              {canProgram && (
                <>
                  <div style={{ fontWeight: 800, fontSize: 'var(--t-sm)', marginTop: 4 }}>Как перенести</div>
                  <ChoiceList
                    value={mode}
                    onChange={(m) => { setMode(m); if (m === 'progressive' && weeks < 8) setWeeks(8); }}
                    options={[
                      { value: 'as_is', label: 'Как в источнике', hint: 'упражнения, подходы и веса — ваши; неделя повторяется' },
                      { value: 'progressive', label: 'С прогрессией и разгрузками', hint: 'ваши упражнения, а нагрузка растёт неделя за неделей, разгрузки — по плану' },
                    ]}
                  />
                  {/* в файле расписано несколько недель (блок на 13 недель) — их число тоже вариант: раньше
                      были только 4, 8 и 12, и 13-я неделя (итоговый тест) терялась */}
                  {(() => {
                    const src = new Set(parsed.days.map((d) => d.week ?? 1)).size;
                    const opts = [...new Set([4, 8, 12, ...(src > 1 && src <= 16 ? [src] : [])])].sort((a, b) => a - b);
                    return (
                      <Segmented
                        value={String(weeks)}
                        onChange={(v) => setWeeks(Number(v))}
                        options={opts.map((n) => ({ value: String(n), label: n === src && ![4, 8, 12].includes(n) ? `${n} нед, как в файле` : `${n} нед` }))}
                      />
                    );
                  })()}
                  {unresolved > 0 && (
                    <div style={{ fontSize: 12, color: 'var(--partial)', lineHeight: 1.4 }}>
                      {pluralRu(unresolved, 'упражнение', 'упражнения', 'упражнений')} без пары в базе не войдут — нажмите на них, чтобы выбрать.
                    </div>
                  )}
                  <Button full onClick={buildProgram} disabled={busy}>
                    {busy ? 'Собираю…' : (<><Icon name="sparkles" size={15} />Собрать программу</>)}
                  </Button>
                </>
              )}
            </>
          )}

          {history && (
            <>
              <Card style={{ padding: 12 }}>
                <div style={{ fontWeight: 800, fontSize: 'var(--t-sm)', marginBottom: 6 }}>Упражнения</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {names.map(([n, count]) => (
                    <ExerciseRow key={n} raw={n} pick={resolve(n)} detail={pluralRu(count, 'раз', 'раза', 'раз')} confidence={result?.matches[n]?.confidence ?? 0} onFix={() => setFixing(n)} />
                  ))}
                </div>
              </Card>
              <Card style={{ padding: 12 }}>
                <div style={{ fontWeight: 800, fontSize: 'var(--t-sm)', marginBottom: 6 }}>Тренировки</div>
                {parsed.workouts.slice(0, 8).map((w, i) => (
                  <div key={i} style={{ display: 'flex', gap: 8, fontSize: 12.5, padding: '4px 0', color: 'var(--text-dim)' }}>
                    <span className="mono" style={{ flexShrink: 0, color: 'var(--text)' }}>{w.date ? fmtDate(w.date) : 'без даты'}</span>
                    <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{w.title} · {pluralRu(w.exercises.length, 'упражнение', 'упражнения', 'упражнений')}</span>
                  </div>
                ))}
                {parsed.workouts.length > 8 && <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 4 }}>и ещё {parsed.workouts.length - 8}</div>}
              </Card>
              {unresolved > 0 && (
                <div style={{ fontSize: 12, color: 'var(--partial)', lineHeight: 1.4 }}>
                  {pluralRu(unresolved, 'упражнение', 'упражнения', 'упражнений')} без пары в базе не войдут — нажмите на них, чтобы выбрать.
                </div>
              )}
              {historySaved ? (
                <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 'var(--t-sm)', color: 'var(--text-dim)', lineHeight: 1.45 }}>
                  <Icon name="check" size={16} strokeWidth={2.4} style={{ color: 'var(--text)', flexShrink: 0, marginTop: 1 }} />
                  <span>В истории — прогресс и рекорды уже учитывают эти тренировки.</span>
                </div>
              ) : (
                <Button full onClick={saveHistory} disabled={busy}>
                  {busy ? 'Добавляю…' : (<><Icon name="check" size={16} strokeWidth={2.4} />Добавить в историю</>)}
                </Button>
              )}
              {canProgram && (
                <>
                  <Button full variant={historySaved ? undefined : 'surface'} onClick={diaryToProgram} disabled={busy}>
                    <Icon name="sparkles" size={15} />
                    Сделать из них программу
                  </Button>
                  {!historySaved && (
                    <div style={{ fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.45, marginTop: -2 }}>
                      Каждая тренировка последнего круга станет днём программы, веса — ваши.
                    </div>
                  )}
                </>
              )}
              {historySaved && (
                <Button full variant="surface" onClick={close}>Готово</Button>
              )}
            </>
          )}
          <button
            onClick={() => {
              setFixing(null);
              // из программы, сделанной по дневнику, — назад к дневнику; иначе — к выбору источника
              if (fromDiary) { setResult(fromDiary.diary); setFromDiary(null); } else { setResult(null); setHistorySaved(false); }
            }}
            style={{ minHeight: 44, border: 0, background: 'none', color: 'var(--text-dim)', fontWeight: 700, fontSize: 'var(--t-sm)' }}
          >
            {fromDiary ? 'Назад к дневнику' : 'Другой источник'}
          </button>
        </div>
        <FixSheet
          raw={fixing}
          suggestions={fixing ? result?.matches[fixing]?.suggestions ?? [] : []}
          current={fixing ? resolve(fixing) : undefined}
          onPick={(p) => { if (fixing) setPicks((s) => ({ ...s, [fixing]: p })); setFixing(null); }}
          onClose={() => setFixing(null)}
        />
      </Sheet>
    );
  }

  return (
    <Sheet open onClose={close} title="Перенести тренировки">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-dim)', lineHeight: 1.45 }}>
          Из заметок, дневника, Excel или другого приложения. Разложим по дням и найдём упражнения в базе{canProgram ? '; программу можно перенести как есть или с прогрессией' : ''}.
        </div>
        <Segmented<Source>
          value={source}
          onChange={setSource}
          options={[{ value: 'text', label: 'Текст' }, { value: 'file', label: 'Файл' }, { value: 'photo', label: 'Фото' }]}
        />
        {source === 'text' && (
          <>
            <TextArea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={EXAMPLE}
              rows={9}
              aria-label="Текст тренировок"
              style={{ minHeight: 190, fontSize: 14, lineHeight: 1.45 }}
            />
            <div style={{ fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.45 }}>
              Подойдут заметки и сообщения, ячейки, скопированные из Excel или Google Таблиц, и дневник с датами — он станет историей тренировок{canProgram ? ', а при желании и программой' : ''}.
            </div>
          </>
        )}
        {source === 'file' && (
          <>
            <input ref={fileRef} type="file" accept=".xlsx,.csv,.tsv,.txt,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" style={{ display: 'none' }} onChange={(e) => { void pickFile(e.target.files?.[0]); e.target.value = ''; }} />
            <Button variant="surface" full onClick={() => fileRef.current?.click()}>
              <Icon name="note" size={15} />
              {file ? 'Другой файл' : 'Выбрать файл'}
            </Button>
            {file && (
              <Card style={{ padding: 10 }}>
                <div style={{ fontWeight: 700, fontSize: 'var(--t-sm)', overflowWrap: 'anywhere' }}>{file.name}</div>
                <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 2 }}>{pluralRu(file.text.split('\n').filter((l) => l.trim()).length, 'строка', 'строки', 'строк')}</div>
              </Card>
            )}
            <div style={{ fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.45 }}>
              Excel (.xlsx), CSV или текст. Выгрузки Strong и Hevy («Настройки → Экспорт данных») переносятся историей — с датами и каждым подходом.
            </div>
          </>
        )}
        {source === 'photo' && (
          <>
            <input ref={photoRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => { void pickPhoto(e.target.files?.[0]); e.target.value = ''; }} />
            <Button variant="surface" full onClick={() => photoRef.current?.click()}>
              <Icon name="camera" size={15} />
              {photo ? 'Другое фото' : 'Выбрать фото или скриншот'}
            </Button>
            {photo && <img src={photo.url} alt="Выбранное фото" style={{ width: '100%', maxHeight: 260, objectFit: 'contain', borderRadius: 14, background: 'var(--surface-2)' }} />}
            <div style={{ fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.45 }}>
              Страница дневника, программа картинкой или скриншот другого приложения — разберёт ИИ.
            </div>
          </>
        )}
        <Button full onClick={parse} disabled={!ready || busy}>
          {busy ? 'Разбираю…' : (<><Icon name="sparkles" size={15} />Разобрать</>)}
        </Button>
      </div>
    </Sheet>
  );
}

/** Упражнение из источника: что нашли в базе (или «не нашли»), схема, нажатие — заменить. */
function ExerciseRow({ raw, pick, detail, confidence, onFix }: { raw: string; pick: Pick | undefined; detail: string; confidence: number; onFix: () => void }) {
  const removed = pick === null;
  const missing = pick === undefined;
  const renamed = !!pick && pick.name.toLowerCase().replace(/ё/g, 'е') !== raw.toLowerCase().replace(/ё/g, 'е');
  const note = missing ? 'не нашли в базе — выбрать'
    : removed ? 'не переносим'
    : renamed ? `в источнике: «${raw}»${confidence > 0 && confidence < 0.8 ? ' · проверьте' : ''}`
    : null;
  return (
    <button
      onClick={() => { haptics.selection(); onFix(); }}
      aria-label={missing ? `«${raw}» — не нашли в базе, выбрать` : removed ? `«${raw}» — убрано, вернуть` : `«${raw}» — ${pick!.name}, заменить`}
      style={{
        display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '6px 8px', borderRadius: 12, textAlign: 'left',
        border: `1px solid ${missing ? 'var(--partial)' : 'var(--line)'}`, background: 'var(--surface-2)', color: 'var(--text)', opacity: removed ? 0.55 : 1,
      }}
    >
      {pick ? <TechniqueThumb mediaId={pick.mediaId} exerciseId={pick.exerciseId} size={36} radius={9} animate={false} /> : (
        <span aria-hidden style={{ width: 36, height: 36, borderRadius: 9, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface)', color: missing ? 'var(--partial)' : 'var(--text-mute)' }}>
          <Icon name={missing ? 'warning' : 'close'} size={15} />
        </span>
      )}
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 13, fontWeight: 700, lineHeight: 1.3, overflowWrap: 'anywhere', textDecoration: removed ? 'line-through' : 'none' }}>
          {pick ? pick.name : raw}
        </span>
        {/* схема — справа; под названием — только то, что надо проверить */}
        {note && (
          <span style={{ display: 'block', fontSize: 11.5, color: missing ? 'var(--partial)' : 'var(--text-mute)', marginTop: 1, lineHeight: 1.35, overflowWrap: 'anywhere' }}>
            {note}
          </span>
        )}
      </span>
      {!missing && !removed && <span className="mono" style={{ flexShrink: 0, fontSize: 11.5, fontWeight: 700, color: 'var(--text-dim)' }}>{detail}</span>}
    </button>
  );
}

/** Выбор упражнения для названия из источника: варианты, поиск по базе, «не переносить». */
function FixSheet({ raw, suggestions, current, onPick, onClose }: {
  raw: string | null;
  suggestions: Array<{ exerciseId: string; name: string; mediaId: string | null }>;
  current: Pick | undefined;
  onPick: (p: Pick) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState('');
  useEffect(() => { setQ(''); }, [raw]);
  const query = q.trim();
  const { data: found = [] } = useQuery({
    queryKey: ['import-search', query],
    queryFn: () => api.searchExercises(query),
    enabled: query.length >= 2,
    staleTime: 60_000,
  });
  const list = query.length >= 2
    ? found.slice(0, 8).map((e) => ({ exerciseId: e.id, name: e.nameRu, mediaId: e.mediaId ?? null }))
    : suggestions;
  return (
    <Sheet local open={raw != null} onClose={onClose} title={raw ? `«${raw}»` : undefined}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <TextField value={q} onChange={(e) => setQ(e.target.value)} placeholder="Найти в базе" aria-label="Найти упражнение в базе" />
        {!list.length && <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', padding: '6px 2px' }}>{query.length >= 2 ? 'Ничего не нашли — попробуйте другое слово' : 'Похожих нет — найдите в базе'}</div>}
        {list.map((s) => (
          <button
            key={s.exerciseId}
            onClick={() => { haptics.selection(); onPick(s); }}
            style={{
              display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: 8, borderRadius: 12, textAlign: 'left',
              border: `1px solid ${current?.exerciseId === s.exerciseId ? 'var(--text)' : 'var(--line)'}`, background: 'var(--surface-2)', color: 'var(--text)',
            }}
          >
            <TechniqueThumb mediaId={s.mediaId} exerciseId={s.exerciseId} size={40} radius={10} animate={false} />
            <span style={{ flex: 1, minWidth: 0, fontSize: 13.5, fontWeight: 700, lineHeight: 1.3, overflowWrap: 'anywhere' }}>{s.name}</span>
          </button>
        ))}
        <button
          onClick={() => onPick(null)}
          style={{ minHeight: 44, border: 0, background: 'none', color: 'var(--fatigued)', fontWeight: 700, fontSize: 'var(--t-sm)' }}
        >
          Не переносить это упражнение
        </button>
      </div>
    </Sheet>
  );
}
