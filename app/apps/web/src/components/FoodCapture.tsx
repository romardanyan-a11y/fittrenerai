import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { FoodItem, MealSlot } from '@fit/shared';
import { mealSlotAt, scaleFoodItem, sumFood } from '@fit/domain';
import { api } from '../api/index.js';
import { compressImage } from '../lib/image.js';
import { errorText } from '../lib/errors.js';
import { UpgradeNudge } from './UpgradeNudge.js';
import { useApp } from '../store/app.js';
import { haptics } from '../platform/telegram.js';
import { Sheet, Button, Segmented, TextArea, Skeleton } from './ui.js';
import { Icon } from './Icon.js';
import { useVoiceInput } from '../lib/voice.js';

/** Кнопка голоса: тап — слушаю (красный круг и секунды), тап — готово. */
export function VoiceButton({ voice, size = 48 }: { voice: ReturnType<typeof useVoiceInput>; size?: number }) {
  return (
    <button
      type="button"
      onClick={voice.toggle}
      disabled={voice.busy}
      aria-label={voice.listening ? 'Остановить запись' : 'Сказать голосом'}
      aria-pressed={voice.listening}
      className={voice.listening ? 'voice-btn on' : 'voice-btn'}
      style={{ width: voice.listening && voice.sec > 0 ? size + 22 : size, height: size }}
    >
      <Icon name="mic" size={20} strokeWidth={voice.listening ? 2.3 : 1.9} />
      {voice.listening && voice.sec > 0 && <span className="num" style={{ fontSize: 12 }}>{voice.sec}</span>}
      {voice.busy && <span style={{ fontSize: 12 }}>…</span>}
    </button>
  );
}

export const MEAL_RU: Record<MealSlot, string> = { breakfast: 'Завтрак', lunch: 'Обед', snack: 'Перекус', dinner: 'Ужин' };
export const MEAL_ORDER: MealSlot[] = ['breakfast', 'lunch', 'snack', 'dinner'];

/** text — с готовым текстом (строка «Что съел?» в «Питании») распознаётся сразу, без шага ввода */
export type FoodSource = { kind: 'photo'; file: File } | { kind: 'label'; file: File } | { kind: 'text'; text?: string };

/** «2026-09-29» по часам телефона — тот же день, что считает сервер по tz телефона. */
export function localToday(): string {
  return new Date().toLocaleDateString('en-CA');
}

function foodError(e: unknown): string {
  const code = e instanceof Error ? e.message : '';
  if (code === 'LIMIT_REACHED') return 'Распознавания на этот месяц закончились. Пока можно записывать вручную.';
  if (code === 'AI_FAILED' || code === 'AI_UNAVAILABLE') return 'Не получилось распознать. Попробуй ещё раз или запиши вручную.';
  if (code === 'FILE_TOO_LARGE') return 'Фото слишком большое — сфотографируй ещё раз.';
  if (code === 'BAD_FILE') return 'Этот формат фото не подходит — сфотографируй ещё раз.';
  return errorText(e, 'Не получилось распознать. Попробуй ещё раз.');
}

type Phase = 'input' | 'loading' | 'review' | 'error';

/**
 * Счётчик калорий по фото или тексту. ИИ отдаёт черновик — продукты с граммами и КБЖУ, —
 * человек поправляет вес ползунком (калории пересчитываются сами), выбирает приём пищи
 * и записывает. Черновик без правки не пишем: вес порции на глаз ИИ угадывает хуже всего.
 */
export function FoodReviewSheet({ clientId, date, source, onClose }: {
  clientId: string;
  /** день дневника, куда записать */
  date: string;
  source: FoodSource | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  // шторка доигрывает уход сама — содержимое держим от последнего источника
  const [shown, setShown] = useState<FoodSource | null>(source);
  const [phase, setPhase] = useState<Phase>('input');
  const [text, setText] = useState('');
  const [base, setBase] = useState<FoodItem[]>([]);
  const [grams, setGrams] = useState<number[]>([]);
  const [removed, setRemoved] = useState<Set<number>>(new Set());
  const [note, setNote] = useState<string | null>(null);
  const [left, setLeft] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [limitHit, setLimitHit] = useState(false);
  const [meal, setMeal] = useState<MealSlot>('lunch');
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  // фото сохранено на сервере — привяжем к записям, чтобы тренер видел тарелку
  const [photoId, setPhotoId] = useState<string | null>(null);
  const run = useRef(0);
  // этикетка: масса упаковки — для ползунка и подсказки
  const [labelPack, setLabelPack] = useState<number | null>(null);
  const prompt = useApp((s) => s.prompt);
  // голосом: «гречка с курицей и салат» — дописывается в поле
  const voice = useVoiceInput(clientId, (said) => setText((t) => (t.trim() ? `${t.trim()}, ${said}` : said)));

  /** Точный вес числом — по этикетке он известен до грамма, ползунком неудобно. */
  async function typeGrams(i: number) {
    const v = await prompt({ title: 'Сколько граммов?', defaultValue: String(grams[i] ?? ''), inputMode: 'numeric', confirmLabel: 'Готово' });
    const n = Math.round(Number((v ?? '').replace(',', '.')));
    if (v != null && Number.isFinite(n) && n > 0 && n <= 3000) setGrams((g) => g.map((x, j) => (j === i ? n : x)));
  }

  useEffect(() => {
    if (!source) return;
    setShown(source);
    setBase([]); setGrams([]); setRemoved(new Set()); setNote(null); setError(''); setText(''); setPhotoId(null);
    setMeal(date === localToday() ? mealSlotAt(new Date().getHours()) : 'lunch');
    if (source.kind === 'photo' || source.kind === 'label') {
      const url = URL.createObjectURL(source.file);
      setPreview(url);
      void recognize(source);
      return () => URL.revokeObjectURL(url);
    }
    setPreview(null);
    if (source.text?.trim()) {
      setText(source.text.trim());
      void recognize(source, source.text.trim());
      return;
    }
    setPhase('input');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source]);

  async function recognize(src: FoodSource, typed?: string) {
    const id = ++run.current;
    setPhase('loading');
    setError('');
    try {
      // этикетку ужимаем меньше: мелкий шрифт таблицы должен читаться
      const res = src.kind === 'photo'
        ? await api.recognizeFoodPhoto(clientId, await compressImage(src.file))
        : src.kind === 'label'
          ? await api.recognizeFoodLabel(clientId, await compressImage(src.file, 1800, 0.88))
          : await api.recognizeFoodText(clientId, typed ?? '');
      if (id !== run.current) return;
      setLeft(res.left);
      setPhotoId(res.photoId ?? null);
      if (res.notFood || res.items.length === 0) {
        setError(src.kind === 'photo' ? 'Не вижу на фото еды. Сфотографируй тарелку сверху, чтобы она была целиком.'
          : src.kind === 'label' ? 'Не вижу таблицу «пищевая ценность». Сфотографируй её поближе, чтобы цифры читались.'
          : 'Не понял, что за еда. Напиши чуть подробнее — например, «гречка 200 г и котлета».');
        setPhase('error');
        return;
      }
      haptics.success();
      setBase(res.items);
      // этикетка — на 100 г; по умолчанию вся упаковка, если она «на один раз» (йогурт, батончик)
      const pack = res.label?.packageGrams ?? null;
      setLabelPack(src.kind === 'label' ? pack : null);
      setGrams(res.items.map((i) => (src.kind === 'label' ? (pack && pack <= 400 ? pack : 100) : i.grams)));
      setRemoved(new Set());
      setNote(res.note);
      setPhase('review');
    } catch (e) {
      if (id !== run.current) return;
      setError(foodError(e));
      setLimitHit(e instanceof Error && e.message === 'LIMIT_REACHED');
      setPhase('error');
    }
  }

  const items = base.map((b, i) => scaleFoodItem(b, grams[i] ?? b.grams)).filter((_, i) => !removed.has(i));
  const total = sumFood(items);

  async function save() {
    if (!shown || !items.length) return;
    setSaving(true);
    try {
      await api.addNutritionItems(clientId, {
        items, meal, source: shown.kind, photoId: photoId ?? undefined, date: date === localToday() ? undefined : date,
      });
      await qc.invalidateQueries({ queryKey: ['nutrition', clientId] });
      haptics.success();
      toast(`${MEAL_RU[meal]}: +${total.kcal} ккал ✓`);
      onClose();
    } catch (e) {
      toast(errorText(e, 'Не удалось записать'));
    } finally {
      setSaving(false);
    }
  }

  // без «съел/съела»: пол в анкете есть не у всех, а угадывать его по имени — хуже
  const title = shown?.kind === 'text' ? 'Опиши, что в тарелке' : shown?.kind === 'label' ? 'Этикетка' : 'Что на тарелке';
  const pastDay = date !== localToday();

  return (
    <Sheet local open={!!source} onClose={onClose} title={title}>
      {pastDay && (
        <div style={{ fontSize: 13, color: 'var(--text-mute)', margin: '-6px 0 12px' }}>
          Запишу на {new Date(`${date}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}
        </div>
      )}

      {shown?.kind === 'text' && phase === 'input' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <TextArea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Например: 2 яйца, тост с маслом и капучино"
            aria-label="Что в тарелке"
            maxLength={500}
            autoFocus
          />
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ flex: 1, fontSize: 12.5, color: 'var(--text-mute)', lineHeight: 1.45 }}>
              Вес пиши, если знаешь — без него посчитаю обычную порцию.
            </div>
            {voice.supported && <VoiceButton voice={voice} />}
          </div>
          <Button full disabled={text.trim().length < 2} onClick={() => void recognize({ kind: 'text' }, text.trim())}>
            <Icon name="sparkles" size={16} />
            Посчитать калории
          </Button>
        </div>
      )}

      {(phase === 'loading' || phase === 'review' || phase === 'error') && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
          {preview ? (
            <img src={preview} alt="" style={{ width: 64, height: 64, borderRadius: 16, objectFit: 'cover', flexShrink: 0, background: 'var(--surface-2)' }} />
          ) : (
            <span style={{ width: 64, height: 64, borderRadius: 16, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--text-dim)' }}>
              <Icon name="edit" size={22} />
            </span>
          )}
          <div style={{ minWidth: 0, flex: 1 }}>
            {phase === 'loading' && (
              <>
                <div style={{ fontWeight: 700, fontSize: 15 }}>Считаю калории…</div>
                <div style={{ fontSize: 12.5, color: 'var(--text-mute)', marginTop: 3 }}>Пара секунд</div>
              </>
            )}
            {phase === 'review' && (
              <>
                <div style={{ fontWeight: 700, fontSize: 15 }}>{shown?.kind === 'label' ? 'Сколько граммов?' : 'Проверь граммы'}</div>
                <div style={{ fontSize: 12.5, color: 'var(--text-mute)', marginTop: 3, lineHeight: 1.4 }}>
                  {shown?.kind === 'label'
                    ? `КБЖУ взяты с упаковки${labelPack ? ` (в ней ${labelPack} г)` : ''} — укажи граммы, нажми на число для точного`
                    : 'Вес на глаз ИИ угадывает хуже всего — подвинь, если порция другая'}
                </div>
              </>
            )}
            {phase === 'error' && shown?.kind === 'text' && (
              <div style={{ fontSize: 13.5, color: 'var(--text-dim)', lineHeight: 1.4, overflowWrap: 'anywhere' }}>«{text.trim()}»</div>
            )}
          </div>
        </div>
      )}

      {phase === 'loading' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Skeleton height={74} radius={16} />
          <Skeleton height={74} radius={16} />
        </div>
      )}

      {phase === 'error' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div role="alert" style={{ display: 'flex', gap: 10, padding: 12, borderRadius: 14, background: 'var(--surface-2)', fontSize: 14, lineHeight: 1.45 }}>
            <Icon name="warning" size={18} />
            <span style={{ minWidth: 0 }}>{error}</span>
          </div>
          {limitHit && <UpgradeNudge kind="food" onBeforeOpen={onClose} />}
          <div style={{ display: 'flex', gap: 8 }}>
            <Button variant="surface" full onClick={onClose}>Закрыть</Button>
            {shown && shown.kind !== 'text'
              ? <Button full onClick={() => void recognize(shown)}>Ещё раз</Button>
              : <Button full onClick={() => setPhase('input')}>Изменить текст</Button>}
          </div>
        </div>
      )}

      {phase === 'review' && (
        <>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {base.map((b, i) => {
              if (removed.has(i)) return null;
              const it = scaleFoodItem(b, grams[i] ?? b.grams);
              const max = shown?.kind === 'label'
                ? Math.max(300, Math.ceil(((labelPack ?? 100) * 1.5) / 10) * 10)
                : Math.max(50, Math.ceil((b.grams * 2.5) / 10) * 10);
              return (
                <div key={i} style={{ padding: '12px 12px 10px', borderRadius: 16, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                    <div style={{ flex: 1, minWidth: 0, fontWeight: 700, fontSize: 15, lineHeight: 1.3, overflowWrap: 'anywhere' }}>{it.name}</div>
                    <span className="mono" style={{ fontWeight: 800, fontSize: 15, flexShrink: 0 }}>{it.kcal} ккал</span>
                    <button
                      onClick={() => { haptics.selection(); setRemoved((r) => new Set(r).add(i)); }}
                      aria-label={`Убрать: ${it.name}`}
                      style={{ width: 32, height: 32, margin: '-6px -6px 0 0', flexShrink: 0, display: 'grid', placeItems: 'center', color: 'var(--text-mute)', background: 'none', border: 0 }}
                    >
                      <Icon name="close" size={15} strokeWidth={2.2} />
                    </button>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 6 }}>
                    <input
                      type="range"
                      className="food-range"
                      min={5}
                      max={max}
                      step={5}
                      value={Math.min(max, grams[i] ?? b.grams)}
                      onChange={(e) => setGrams((g) => g.map((v, j) => (j === i ? Number(e.target.value) : v)))}
                      aria-label={`Вес: ${it.name}, граммов`}
                      style={{ flex: 1, minWidth: 0 }}
                    />
                    <button
                      onClick={() => void typeGrams(i)}
                      aria-label={`Вес числом: ${it.name}`}
                      className="mono"
                      style={{ minWidth: 64, height: 36, padding: '0 8px', borderRadius: 10, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text)', fontSize: 14, fontWeight: 700, flexShrink: 0 }}
                    >
                      {it.grams} г
                    </button>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 2 }}>Б {it.protein} · Ж {it.fat} · У {it.carbs} г</div>
                </div>
              );
            })}
          </div>

          {note && (
            <div style={{ display: 'flex', gap: 8, marginTop: 10, fontSize: 13, color: 'var(--text-dim)', lineHeight: 1.45 }}>
              <Icon name="warning" size={16} />
              <span style={{ minWidth: 0 }}>{note}</span>
            </div>
          )}

          <div style={{ fontSize: 13, fontWeight: 700, margin: '16px 0 8px' }}>Приём пищи</div>
          <Segmented options={MEAL_ORDER.map((m) => ({ value: m, label: MEAL_RU[m] }))} value={meal} onChange={setMeal} />

          <div style={{ position: 'sticky', bottom: 'calc(-28px - env(safe-area-inset-bottom, 0px))', margin: '14px -16px calc(-28px - env(safe-area-inset-bottom, 0px))', padding: '12px 16px calc(16px + env(safe-area-inset-bottom, 0px))', background: 'var(--surface)', borderTop: '1px solid var(--line-2)' }}>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, marginBottom: 10 }}>
              <span style={{ fontSize: 13, color: 'var(--text-mute)' }}>Б {total.protein} · Ж {total.fat} · У {total.carbs} г</span>
              <span className="display" style={{ fontSize: 22, fontWeight: 800 }}>{total.kcal} ккал</span>
            </div>
            <Button full disabled={saving || items.length === 0} onClick={() => void save()}>
              {saving ? 'Записываю…' : items.length === 0 ? 'Нечего записывать' : 'Записать в дневник'}
            </Button>
            {left != null && left <= 20 && (
              <div style={{ fontSize: 12, color: 'var(--text-mute)', textAlign: 'center', marginTop: 8 }}>
                Распознаваний в этом месяце осталось: {left}
              </div>
            )}
          </div>
        </>
      )}
    </Sheet>
  );
}
