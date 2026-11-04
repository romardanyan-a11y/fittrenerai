import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import type { FoodItem, MealSlot, NutritionPlan, SavedNutritionPlan } from '@fit/shared';
import { mealSlotAt, goalFromText } from '@fit/domain';
import { api } from '../../api/index.js';
import { errorText } from '../../lib/errors.js';
import { fmtDateLong } from '../../lib/dates.js';
import { useApp, useIsSelf } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Button, Ring, ProgressBar, SectionTitle, Skeleton, EmptyState, TextField, ListCard, ListRow, Segmented, Switch, ScrollRow, Sheet, LoadError } from '../../components/ui.js';
import { WaterCard } from '../../components/WaterCard.js';
import { photoUrl } from '../../lib/media.js';
import { Icon } from '../../components/Icon.js';
import { FoodReviewSheet, VoiceButton, MEAL_ORDER, MEAL_RU, localToday, type FoodSource } from '../../components/FoodCapture.js';
import { useVoiceInput } from '../../lib/voice.js';
import { haptics, backButton } from '../../platform/telegram.js';
import { createPortal } from 'react-dom';
import { NutritionPlanEditor, planTemplate } from '../../components/NutritionPlanEditor.js';
import { RecipesSection } from '../../components/Recipes.js';
import { AdaptiveEnergyCard } from '../../components/energy/AdaptiveEnergyCard.js';
import { YesterdayMeals } from '../../components/energy/YesterdayMeals.js';

/**
 * Питание: дневник по дням и приёмам пищи, счётчик калорий по фото и тексту,
 * сохранённый AI-план. У клиента — вкладка, у тренера — панель из карточки клиента.
 *
 * Открывают трое, и говорить с ними надо по-разному (К6): тренер смотрит на
 * клиента («вы», «клиент»), клиент и тот, кто занимается сам, — на себя («ты»).
 * План составляют тренер и «сам себе»; клиент тренера видит план только для
 * чтения — его ведёт тренер, да и AI-лимит тарифа тренерский (сервер это
 * тоже не пропустит).
 */
/** Панель поверх экрана — или просто содержимое, если «Питание» вкладкой в карточке клиента. */
function PanelOrInline({ embedded, onClose, subtitle, asTab, children }: { embedded?: boolean; onClose: () => void; subtitle?: string; asTab?: boolean; children: React.ReactNode }) {
  if (embedded) return <>{children}</>;
  return <Panel open onClose={onClose} title="Питание" subtitle={subtitle} variant={asTab ? 'tab' : 'overlay'}>{children}</Panel>;
}

export function NutritionPanel({ asTab, embedded, clientId: ownId }: { asTab?: boolean; embedded?: boolean; clientId?: string } = {}) {
  const { ctx, close } = useOverlay();
  // вкладка «Питание» у клиента передаёт свой id; из карточки клиента у тренера — через оверлей
  const clientId = ownId ?? (ctx.clientId as string);
  const toast = useApp((s) => s.toast);
  const confirm = useApp((s) => s.confirm);
  const prompt = useApp((s) => s.prompt);
  const forClient = useApp((s) => s.viewRole === 'client');
  const isSelf = useIsSelf();
  const canGenerate = !forClient || isSelf;
  const qc = useQueryClient();
  // цель для «под мою цель» в рецептах: клиент — из своей анкеты, тренер — из карточки клиента
  // свою карточку спрашиваем только у клиента: у тренера её нет (сервер ответит CLIENT_NOT_FOUND)
  const { data: me } = useQuery({ queryKey: ['me-client'], queryFn: () => api.getMyClient(), enabled: forClient });
  const { data: viewedClient } = useQuery({ queryKey: ['client', clientId], queryFn: () => api.getClient(clientId), enabled: !forClient && !!clientId });
  const recipeGoal = goalFromText((forClient ? me?.primaryGoal : viewedClient?.primaryGoal) ?? null);

  const today = localToday();
  // полоска недели заканчивается weekEnd; выбранный день — date (внутри этой недели)
  const [weekEnd, setWeekEnd] = useState(today);
  const [date, setDate] = useState(today);
  const { data: day, isLoading, isError: dayFailed, error: dayError, refetch: refetchDay } = useQuery({
    queryKey: ['nutrition', clientId, date],
    queryFn: () => api.getNutrition(clientId, date === today ? undefined : date),
    placeholderData: keepPreviousData,
  });
  const { data: weekDay } = useQuery({
    queryKey: ['nutrition', clientId, weekEnd],
    queryFn: () => api.getNutrition(clientId, weekEnd === today ? undefined : weekEnd),
    placeholderData: keepPreviousData,
  });
  // план сохраняется на сервере при составлении — панель показывает последний
  const { data: saved, isLoading: planLoading } = useQuery({
    queryKey: ['nutrition-plan', clientId],
    queryFn: () => api.getSavedNutritionPlan(clientId),
  });
  const plan = saved?.plan ?? null;

  const [genLoading, setGenLoading] = useState(false);
  const [sendingPlan, setSendingPlan] = useState(false);
  // план руками: тренер (и занимающийся сам) правит приёмы, продукты, КБЖУ и нормы
  const [editingPlan, setEditingPlan] = useState<NutritionPlan | null>(null);
  const [savingPlan, setSavingPlan] = useState(false);

  async function savePlan(p: NutritionPlan, apply: boolean) {
    setSavingPlan(true);
    try {
      // нормы в дневник: включили — ставим; выключили, а были тренерские — вернуть расчёт по анкете
      const applyTargets = apply ? true : day?.targetsSource === 'coach' ? false : undefined;
      const next = await api.saveNutritionPlan(clientId, p, { applyTargets });
      qc.setQueryData(['nutrition-plan', clientId], next);
      void qc.invalidateQueries({ queryKey: ['nutrition', clientId] });
      setEditingPlan(null);
      haptics.success();
      toast(apply ? 'План сохранён, нормы — в дневнике клиента ✓' : 'План сохранён ✓');
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить план'));
    } finally {
      setSavingPlan(false);
    }
  }

  const [adding, setAdding] = useState(false);
  // «Другой способ» записать еду — одной шторкой: написать, галерея, этикетка, вручную, «как вчера»
  const [logSheet, setLogSheet] = useState(false);
  // «Записать еду» из меню красной кнопки ведёт сюда с ?log=1 — сразу шторка способов;
  // параметр одноразовый: «назад» не должен снова её открывать
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    if (!asTab || !forClient || !params.get('log')) return;
    setLogSheet(true);
    setParams({}, { replace: true });
  }, [asTab, forClient, params, setParams]);
  const [mealName, setMealName] = useState('');
  const [mealKcal, setMealKcal] = useState('');
  const [mealProtein, setMealProtein] = useState('');
  const [mealFat, setMealFat] = useState('');
  const [mealCarbs, setMealCarbs] = useState('');
  const [mealSlot, setMealSlot] = useState<MealSlot>(() => mealSlotAt(new Date().getHours()));
  const [saving, setSaving] = useState(false);

  // счётчик калорий: фото (камера или галерея) или текст → шторка с граммами
  const [source, setSource] = useState<FoodSource | null>(null);
  // «Что съел?» — строкой или голосом прямо в «Питании»: Enter/стрелка — сразу распознать
  const [ask, setAsk] = useState('');
  const voice = useVoiceInput(clientId, (said) => {
    // сказал — сразу считаем: второй раз жать «отправить» после голоса незачем
    const text = ask.trim() ? `${ask.trim()}, ${said}` : said;
    setAsk('');
    setSource({ kind: 'text', text });
  });
  function askFood() {
    const text = ask.trim();
    if (text.length < 2) return;
    haptics.impact('light');
    setAsk('');
    setSource({ kind: 'text', text });
  }
  // фото тарелки крупно — тренеру, чтобы разглядеть, что клиент ел на самом деле
  const [viewPhoto, setViewPhoto] = useState<string | null>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const labelRef = useRef<HTMLInputElement>(null);
  function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    // сброс — чтобы то же фото можно было выбрать ещё раз после ошибки
    e.target.value = '';
    if (file) setSource({ kind: 'photo', file });
  }
  function onPickLabel(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) setSource({ kind: 'label', file });
  }

  // частая еда и «как вчера» — запись в один тап
  const { data: quick } = useQuery({
    queryKey: ['nutrition', clientId, 'quick'],
    queryFn: () => api.getQuickFoods(clientId),
    enabled: forClient,
  });
  const [quickBusy, setQuickBusy] = useState<string | null>(null);
  // состояние обновится только после перерисовки, а второе касание придёт раньше
  const quickLock = useRef(false);
  async function logQuick(key: string, items: FoodItem[], meal: MealSlot, label: string) {
    if (quickLock.current) return;
    quickLock.current = true;
    setQuickBusy(key);
    try {
      await api.addNutritionItems(clientId, { items, meal, source: 'repeat' });
      await qc.invalidateQueries({ queryKey: ['nutrition', clientId] });
      haptics.success();
      toast(`${MEAL_RU[meal]}: ${label}`);
    } catch (e) {
      toast(errorText(e, 'Не удалось записать'));
    } finally {
      quickLock.current = false;
      setQuickBusy(null);
    }
  }
  const addFrequent = (f: FoodItem) => logQuick(`f-${f.name}`, [f], mealSlotAt(new Date().getHours()), `+${f.kcal} ккал`);
  const repeatYesterday = (y: { meal: MealSlot; kcal: number; items: FoodItem[] }) => logQuick(`y-${y.meal}`, y.items, y.meal, `как вчера, +${y.kcal} ккал`);

  function pickDay(d: string) {
    if (d === date) return;
    haptics.selection();
    setDate(d);
  }
  function shiftWeek(dir: -1 | 1) {
    haptics.selection();
    const next = shiftDate(weekEnd, dir * 7);
    const end = next > today ? today : next;
    setWeekEnd(end);
    setDate(end);
  }

  async function generatePlan() {
    setGenLoading(true);
    try {
      const p = await api.generateNutritionPlan(clientId);
      const next: SavedNutritionPlan = { plan: p, savedAt: new Date().toISOString() };
      qc.setQueryData(['nutrition-plan', clientId], next);
      toast(plan ? 'Новый вариант сохранён ✓' : 'План составлен и сохранён ✓');
    } catch (e) {
      toast(errorText(e, forClient ? 'Не удалось составить план' : 'Не удалось сгенерировать план'));
    } finally {
      setGenLoading(false);
    }
  }

  async function sendPlan() {
    setSendingPlan(true);
    try {
      await api.sendNutritionPlan(clientId);
      toast('План отправлен клиенту в Telegram ✓');
    } catch (e) {
      toast(errorText(e, 'Не удалось отправить план'));
    } finally {
      setSendingPlan(false);
    }
  }

  async function addMeal() {
    const kcal = Number(mealKcal.replace(',', '.'));
    if (!mealName.trim()) { toast(forClient ? 'Напиши, что за еда' : 'Укажите, что за еда'); return; }
    if (!Number.isFinite(kcal) || kcal <= 0) { toast(forClient ? 'Укажи калорийность' : 'Укажите калорийность'); return; }
    if (kcal > 5000) { toast(forClient ? 'Больше 5000 ккал за приём — проверь число' : 'Больше 5000 ккал за приём — проверьте число'); return; }
    // Б/Ж/У — по желанию: пустое поле не отправляем вовсе, а не шлём 0
    const protein = grams(mealProtein);
    const fat = grams(mealFat);
    const carbs = grams(mealCarbs);
    if ([protein, fat, carbs].some((g) => Number.isNaN(g))) { toast('Б/Ж/У — только числа, в граммах'); return; }
    if ((protein ?? 0) > 500 || (fat ?? 0) > 500 || (carbs ?? 0) > 1000) {
      toast(forClient ? 'Слишком много граммов за один приём — проверь Б/Ж/У' : 'Слишком много граммов за один приём — проверьте Б/Ж/У');
      return;
    }
    setSaving(true);
    try {
      await api.addNutritionEntry(clientId, {
        name: mealName.trim(), kcal: Math.round(kcal), protein, fat, carbs, meal: mealSlot,
        date: date === today ? undefined : date,
      });
      await qc.invalidateQueries({ queryKey: ['nutrition', clientId] });
      setMealName(''); setMealKcal(''); setMealProtein(''); setMealFat(''); setMealCarbs('');
      setAdding(false);
      toast(`${MEAL_RU[mealSlot]}: +${Math.round(kcal)} ккал`);
    } catch (e) {
      toast(errorText(e, 'Не удалось добавить'));
    } finally {
      setSaving(false);
    }
  }

  async function editComment(slot: MealSlot, current: string | undefined) {
    const text = await prompt({
      title: `Комментарий к ${MEAL_RU_OF[slot]}`,
      message: 'Клиент увидит его в дневнике, и он придёт ему в Telegram. Пустое поле — убрать.',
      placeholder: 'Например: хороший обед, добавь овощей',
      defaultValue: current ?? '',
      confirmLabel: current ? 'Сохранить' : 'Отправить',
      maxLength: 600,
      multiline: true,
      // частые ответы — одним касанием (как шаблоны ответов тренера в Everfit)
      suggestions: ['Отлично! 👍', 'Добавь овощей 🥦', 'Больше белка: мясо, рыба, творог', 'Порция великовата', 'Не забывай про воду 💧'],
      // был комментарий — пустое поле его убирает (раньше кнопка при пустом поле не нажималась)
      allowEmpty: !!current,
    });
    if (text == null) return;
    try {
      await api.commentMeal(clientId, { date, meal: slot, text });
      await qc.invalidateQueries({ queryKey: ['nutrition', clientId] });
      toast(text.trim() ? 'Комментарий отправлен клиенту ✓' : 'Комментарий убран');
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить'));
    }
  }

  async function setReminders(on: boolean) {
    try {
      await api.setFoodReminders(clientId, on);
      await qc.invalidateQueries({ queryKey: ['nutrition', clientId] });
      toast(on ? 'Напомню вечером, если за день ничего не записано' : 'Вечерние напоминания выключены');
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить'));
    }
  }

  async function removeMeal(id: string, name: string) {
    const ok = await confirm({ title: `Удалить «${name}»?` });
    if (!ok) return;
    try {
      await api.deleteNutritionEntry(id);
      await qc.invalidateQueries({ queryKey: ['nutrition', clientId] });
    } catch (e) {
      toast(errorText(e, 'Не удалось удалить'));
    }
  }

  // у клиента вкладка и так «Питание» — подпись под заголовком повторяла экран (облик «Воздух»)
  const subtitle = forClient ? undefined : 'дневник клиента';

  if (!day && dayFailed) {
    return (
      <PanelOrInline embedded={embedded} onClose={close} subtitle={subtitle} asTab={asTab}>
        <LoadError error={dayError} what="питание" onRetry={() => void refetchDay()} />
      </PanelOrInline>
    );
  }
  if (isLoading || !day) {
    return (
      <PanelOrInline embedded={embedded} onClose={close} subtitle={subtitle} asTab={asTab}>
        <Skeleton height={86} radius={16} style={{ marginBottom: 12 }} />
        <Skeleton height={190} radius={16} style={{ marginBottom: 12 }} />
        <Skeleton height={100} radius={16} />
      </PanelOrInline>
    );
  }

  // занимающийся сам ставит норму себе сам: на сервере она лежит там же, где тренерская
  const coachTargets = day.targetsSource === 'coach' && !isSelf;
  const remaining = Math.max(0, day.targetKcal - day.consumedKcal);
  const over = day.consumedKcal - day.targetKcal;
  // Б/Ж/У вписывают не всегда — полоски показываем, когда за день есть что показать
  const hasMacros = day.protein.current + day.fat.current + day.carbs.current > 0;
  const isToday = date === today;
  const week = weekDay?.week ?? day.week ?? [];
  const photoFile = new Map((day.photos ?? []).map((p) => [p.id, p.fileId]));
  const bySlot = MEAL_ORDER.map((slot) => {
    const meals = day.meals.filter((m) => (m.meal ?? mealSlotAt(Number(m.time.slice(0, 2)) || 12)) === slot);
    const photos = [...new Set(meals.map((m) => m.photoId).filter((p): p is string => !!p && photoFile.has(p)))];
    return { slot, meals, photos, comment: day.comments?.find((c) => c.meal === slot) };
  }).filter((g) => g.meals.length > 0 || g.comment);
  // вода — за сегодня и вчера (забыл вечером); тренер только смотрит
  const waterEditable = forClient && date >= shiftDate(today, -1);

  return (
    <PanelOrInline embedded={embedded} onClose={close} subtitle={subtitle} asTab={asTab}>
      <div className={asTab ? 'stagger-in' : undefined} style={{ display: 'flex', flexDirection: 'column' }}>
        {/* неделя: видно, в какие дни записывал и сколько съел, — тап открывает день */}
        <WeekStrip
          week={week}
          target={day.targetKcal}
          selected={date}
          today={today}
          onPick={pickDay}
          onPrev={() => shiftWeek(-1)}
          onNext={weekEnd < today ? () => shiftWeek(1) : undefined}
        />

        <Card style={{ marginTop: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            {/* съедено к норме дня — чёрной дугой, как кольца на главной (Монохром); перебор — тоном «устал» */}
            <Ring value={day.consumedKcal} max={day.targetKcal || 1} size={116} stroke={10} color={over > 0 ? 'var(--fatigued)' : 'var(--text)'}>
              <div>
                <div className="display" style={{ fontSize: 24, fontWeight: 650, lineHeight: 1 }}>{over > 0 ? `+${over}` : remaining}</div>
                <div style={{ fontSize: 13, color: 'var(--text-mute)', marginTop: 3 }}>{over > 0 ? 'сверх нормы' : 'осталось ккал'}</div>
              </div>
            </Ring>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 14, color: 'var(--text-mute)' }}>{dayLabel(date, today)}</div>
              <div className="display" style={{ fontSize: 22, fontWeight: 650, marginTop: 2, lineHeight: 1.1 }}>{day.consumedKcal}</div>
              <div style={{ fontSize: 14, color: 'var(--text-dim)', marginTop: 2 }}>
                из {day.targetKcal} ккал
                {/* нормы задал тренер в плане питания — не расчёт по анкете */}
                {coachTargets && <span style={{ color: 'var(--text-mute)' }}> · норма от тренера</span>}
              </div>
              {!hasMacros && (
                <div style={{ fontSize: 13, color: 'var(--text-mute)', lineHeight: 1.4, marginTop: 8 }}>
                  {/* норму поставил тренер — «по анкете» здесь было неправдой и спорило с подписью выше */}
                  {day.targetsSource !== 'coach'
                    ? `Норма — по ${forClient ? 'твоей анкете' : 'анкете клиента'}: вес, рост, активность и цель`
                    : isSelf
                    ? 'Это твоя норма, не по анкете'
                    : day.protein.target + day.fat.target + day.carbs.target > 0
                    ? `Б ${day.protein.target} · Ж ${day.fat.target} · У ${day.carbs.target} г — ${forClient ? 'так поставил тренер' : 'из вашего плана питания'}`
                    : forClient ? 'Эту норму поставил тренер' : 'Норма из вашего плана питания'}
                </div>
              )}
            </div>
          </div>
          {/* Б/Ж/У — тремя колонками под кольцом: рядом с ним на узком телефоне цифры налезали на подписи */}
          {hasMacros && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12, marginTop: 14 }}>
              {/* БЖУ — полосками тушью, как на главной: цвета легенды ушли (Монохром, 04.11.2026) */}
              <Macro label="Белки" cur={day.protein.current} target={day.protein.target} color={MACRO_COLOR.protein} />
              <Macro label="Жиры" cur={day.fat.current} target={day.fat.target} color={MACRO_COLOR.fat} />
              <Macro label="Углеводы" cur={day.carbs.current} target={day.carbs.target} color={MACRO_COLOR.carbs} />
            </div>
          )}
        </Card>

        {/* вчерашний приём — одним касанием: без фото и без лимита ИИ */}
        {forClient && isToday && <YesterdayMeals clientId={clientId} />}

        {/* счётчик калорий — тому, кто ест: клиенту и занимающемуся самому */}
        {forClient && (
          <Card style={{ marginTop: 12, padding: 14 }}>
            {/* ИИ на виду (по «Роме» владельца): написал или сказал — калории и БЖУ сразу.
                Раньше текст прятался в «Другой способ → Написать словами», голоса не было */}
            <div style={{ fontWeight: 650, fontSize: 16 }}>Что съел?</div>
            <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 3, lineHeight: 1.45 }}>
              Напиши, скажи или сфотографируй — посчитаю калории и БЖУ.
            </div>
            <form className="food-ask" onSubmit={(e) => { e.preventDefault(); askFood(); }}>
              <input
                value={ask}
                onChange={(e) => setAsk(e.target.value.slice(0, 500))}
                placeholder="2 яйца, тост и капучино"
                aria-label="Что съел"
                enterKeyHint="send"
              />
              {ask.trim().length >= 2 ? (
                <button type="submit" className="send" aria-label="Посчитать калории" data-ripple><Icon name="send" size={20} /></button>
              ) : voice.supported ? (
                <VoiceButton voice={voice} />
              ) : null}
            </form>
            {/* фото — второй главный путь; остальное (галерея, этикетка, вручную, «в один тап») — в шторке */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
              <Button variant="surface" onClick={() => { haptics.impact('light'); cameraRef.current?.click(); }} style={{ flex: '1 1 140px' }}>
                <Icon name="camera" size={17} />
                Фото тарелки
              </Button>
              <Button variant="surface" onClick={() => { haptics.selection(); setLogSheet(true); }} style={{ flex: '1 1 140px' }}>
                Другой способ
              </Button>
            </div>
            <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={onPick} />
            <input ref={galleryRef} type="file" accept="image/*" hidden onChange={onPick} />
            <input ref={labelRef} type="file" accept="image/*" capture="environment" hidden onChange={onPickLabel} />
          </Card>
        )}

        {day.water && (forClient || day.water.glasses > 0) && (
          <WaterCard
            clientId={clientId}
            date={isToday ? undefined : date}
            glasses={day.water.glasses}
            goal={day.water.goal}
            editable={waterEditable}
            style={{ marginTop: 12 }}
          />
        )}

        {/* дневник — по приёмам пищи, как в тарелке дня: завтрак, обед, перекус, ужин */}
        {bySlot.map(({ slot, meals, photos, comment }) => (
          <section key={slot} aria-label={MEAL_RU[slot]}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, margin: '20px 2px 8px' }}>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>{MEAL_RU[slot]}</h3>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span className="mono" style={{ fontSize: 14, color: 'var(--text-mute)' }}>{meals.reduce((t, m) => t + m.kcal, 0)} ккал</span>
                {/* словами, а не значком заметки: тренер видел немой значок у каждого приёма пищи */}
                {!forClient && (
                  <button
                    onClick={() => void editComment(slot, comment?.text)}
                    aria-label={comment ? `Изменить комментарий к ${MEAL_RU_OF[slot]}` : `Комментарий к ${MEAL_RU_OF[slot]}`}
                    style={{ minHeight: 44, padding: '0 2px 0 6px', borderRadius: 10, border: 0, background: 'none', color: 'var(--text)', display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 'var(--t-sm)', fontWeight: 600 }}
                  >
                    <Icon name="note" size={15} />
                    {comment ? 'Изменить' : 'Комментарий'}
                  </button>
                )}
              </span>
            </div>
            {/* тарелки — тренер видит, что клиент ел на самом деле, а не только цифры */}
            {photos.length > 0 && (
              <div style={{ display: 'flex', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
                {photos.map((pid) => (
                  <button
                    key={pid}
                    onClick={() => setViewPhoto(photoUrl(photoFile.get(pid)!))}
                    aria-label="Фото тарелки крупно"
                    style={{ width: 72, height: 72, padding: 0, border: 0, borderRadius: 16, overflow: 'hidden', background: 'var(--surface-2)', flexShrink: 0 }}
                  >
                    <img src={photoUrl(photoFile.get(pid)!)} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                  </button>
                ))}
              </div>
            )}
            {meals.length > 0 && (
              <ListCard>
                {meals.map((meal, i) => (
                  <ListRow key={meal.id} first={i === 0}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 'var(--t-md)', fontWeight: 600, overflowWrap: 'anywhere' }}>{meal.name}</div>
                      <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 2 }}>
                        {[meal.grams ? `${meal.grams} г` : meal.time, mealMacros(meal)].filter(Boolean).join(' · ')}
                      </div>
                    </div>
                    <span className="mono" style={{ fontSize: 'var(--t-md)', fontWeight: 600, flexShrink: 0 }}>{meal.kcal} ккал</span>
                    <button
                      onClick={() => void removeMeal(meal.id, meal.name)}
                      aria-label={`Удалить: ${meal.name}`}
                      // «×» — цель 44 px при прежнем месте в строке
                      style={{ width: 44, height: 44, margin: '-4px -12px -4px 0', color: 'var(--text-mute)', display: 'grid', placeItems: 'center', flexShrink: 0, background: 'none', border: 'none' }}
                    >
                      <Icon name="close" size={15} strokeWidth={2.2} />
                    </button>
                  </ListRow>
                ))}
              </ListCard>
            )}
            {comment && (
              <div style={{ display: 'flex', gap: 10, marginTop: 8, padding: '10px 12px', borderRadius: 14, background: 'var(--surface-2)' }}>
                <Icon name="note" size={16} />
                <div style={{ minWidth: 0, fontSize: 14, lineHeight: 1.45 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-dim)', marginBottom: 2 }}>{forClient ? 'Тренер' : 'Ваш комментарий'}</div>
                  <div style={{ overflowWrap: 'anywhere' }}>{comment.text}</div>
                </div>
              </div>
            )}
          </section>
        ))}

        {day.meals.length === 0 && !adding && (
          <div style={{ marginTop: 16 }}>
            <EmptyState
              icon="apple"
              title={isToday ? 'Сегодня записей пока нет' : 'В этот день записей нет'}
              description={!forClient
                ? 'Клиент ещё не записывал еду за этот день.'
                : isToday
                  ? isSelf
                    ? 'Сфотографируй первую тарелку — калории посчитаю сам.'
                    : 'Сфотографируй первую тарелку — калории посчитаю сам. Тренер увидит твой дневник.'
                  : 'Можно записать задним числом: сфотографируй или напиши — запишу на этот день.'}
            />
          </div>
        )}

        {adding ? (
          <Card style={{ marginTop: 14 }}>
            <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 10 }}>Вручную</div>
            <Segmented options={MEAL_ORDER.map((m) => ({ value: m, label: MEAL_RU[m] }))} value={mealSlot} onChange={setMealSlot} />
            <TextField value={mealName} onChange={(e) => setMealName(e.target.value)} placeholder="Например: Овсянка с бананом" aria-label="Что за еда" autoFocus style={{ marginTop: 10 }} />
            <TextField
              value={mealKcal}
              onChange={(e) => setMealKcal(e.target.value)}
              placeholder="Калорийность, ккал"
              aria-label="Калорийность, ккал"
              inputMode="numeric"
              style={{ marginTop: 8 }}
            />
            {/* Б/Ж/У — по желанию: калорий хватает, но с ними оживают полоски выше */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, marginTop: 8 }}>
              <TextField value={mealProtein} onChange={(e) => setMealProtein(e.target.value)} placeholder="Б, г" inputMode="numeric" aria-label="Белки, г" />
              <TextField value={mealFat} onChange={(e) => setMealFat(e.target.value)} placeholder="Ж, г" inputMode="numeric" aria-label="Жиры, г" />
              <TextField value={mealCarbs} onChange={(e) => setMealCarbs(e.target.value)} placeholder="У, г" inputMode="numeric" aria-label="Углеводы, г" />
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 6 }}>
              Белки, жиры и углеводы — по желанию
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <Button variant="surface" full disabled={saving} onClick={() => setAdding(false)}>Отмена</Button>
              <Button full disabled={saving} onClick={addMeal}>{saving ? 'Сохраняю…' : 'Добавить'}</Button>
            </div>
          </Card>
        ) : !forClient ? (
          <Button full variant="surface" style={{ marginTop: 14 }} onClick={() => { setMealSlot(isToday ? mealSlotAt(new Date().getHours()) : 'lunch'); setAdding(true); }}>
            <Icon name="plus" size={16} strokeWidth={2.2} />
            Добавить приём пищи
          </Button>
        ) : null}

        {/* сколько человек тратит на самом деле; норма меняется только по кнопке */}
        {isToday && (
          <AdaptiveEnergyCard
            clientId={clientId}
            target={{ kcal: day.targetKcal, protein: day.protein.target, fat: day.fat.target, carbs: day.carbs.target }}
            forClient={forClient}
            canSet={canGenerate}
            coachSet={coachTargets}
          />
        )}

        {/* рецепты: поиск, категории и «что съесть сейчас» под остаток дня (владелец 06.10.2026) */}
        <RecipesSection
          clientId={clientId}
          kcalLeft={day.targetKcal - day.consumedKcal}
          proteinLeft={Math.max(0, Math.round(day.protein.target - day.protein.current))}
          goal={recipeGoal}
          canLog
          isToday={isToday}
        />

        {/* вечернее «в дневнике пусто» — выключается и кнопкой под сообщением бота; включить — здесь */}
        {forClient && day.reminders !== undefined && (
          <Card style={{ marginTop: 14, padding: '12px 14px', display: 'flex', alignItems: 'center', gap: 12 }}>
            {/* одной строкой (облик «Воздух»): подробности — в сообщении бота */}
            <div style={{ flex: 1, minWidth: 0, fontWeight: 600, fontSize: 15 }}>
              Напомнить в 20:00, если пусто
            </div>
            <Switch stretch label="Напоминать вечером" on={day.reminders} onChange={(v) => void setReminders(v)} />
          </Card>
        )}

        {/* План питания: последний сохранённый. Клиент тренера видит его только для чтения. */}
        <SectionTitle icon="sparkles">{!forClient ? 'План питания' : canGenerate ? 'Мой план питания' : 'План питания от тренера'}</SectionTitle>
        {planLoading && <Skeleton height={120} radius={16} />}

        {!planLoading && !plan && canGenerate && (
          <Card style={{ background: 'var(--surface-2)', boxShadow: 'none' }}>
            <div style={{ fontSize: 14, lineHeight: 1.5, marginBottom: 10 }}>
              {forClient
                ? 'Рацион на день под твою цель — с калориями и БЖУ.'
                : 'Соберу примерный рацион на день под цель и вес клиента — с калориями и БЖУ. Вы скорректируете под предпочтения. План сохранится, и клиент увидит его у себя.'}
            </div>
            <Button full disabled={genLoading} onClick={generatePlan}>
              {genLoading ? 'Составляю…' : (
              <>
                <Icon name="sparkles" size={16} />
                Составить с ИИ
              </>
            )}
            </Button>
            {/* или руками: скелет дня под нормы, дальше — свои продукты и цифры */}
            <button
              type="button"
              disabled={genLoading}
              onClick={() => setEditingPlan(planTemplate({ kcal: day.targetKcal, protein: day.protein.target, fat: day.fat.target, carbs: day.carbs.target }))}
              style={{ display: 'block', width: '100%', minHeight: 44, marginTop: 4, border: 0, background: 'none', color: 'var(--text-dim)', fontSize: 15, fontWeight: 600 }}
            >
              или составить вручную
            </button>
          </Card>
        )}

        {!planLoading && !plan && !canGenerate && (
          <Card style={{ fontSize: 14, lineHeight: 1.5, color: 'var(--text-dim)' }}>
            Тренер пока не составил тебе план питания. Когда составит — он появится здесь.
          </Card>
        )}

        {plan && saved && (
          <>
            <Card>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 4 }}>
                <span style={{ fontWeight: 600, fontSize: 14 }}>Цель: {goalRu(plan.goal)}</span>
                <span className="mono display" style={{ fontSize: 18, fontWeight: 650 }}>{plan.targetKcal} ккал</span>
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-mute)', marginBottom: 8 }}>составлен {fmtDateLong(saved.savedAt)}</div>
              <div style={{ display: 'flex', gap: 8 }}>
                <MacroPill label="Б" value={plan.protein} color={MACRO_TEXT.protein} />
                <MacroPill label="Ж" value={plan.fat} color={MACRO_TEXT.fat} />
                <MacroPill label="У" value={plan.carbs} color={MACRO_TEXT.carbs} />
              </div>
            </Card>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
              {plan.meals.map((m, i) => (
                <Card key={i} style={{ padding: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                    <span style={{ fontWeight: 600, fontSize: 14 }}>{m.name} <span style={{ fontSize: 12, color: 'var(--text-mute)', fontWeight: 500 }}>{m.time}</span></span>
                    <span className="mono" style={{ fontSize: 14, fontWeight: 600 }}>{m.kcal} ккал</span>
                  </div>
                  <div style={{ fontSize: 14, color: 'var(--text-dim)', marginTop: 4 }}>{m.items.join(' · ')}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 4 }}>Б {m.protein} · Ж {m.fat} · У {m.carbs} г</div>
                </Card>
              ))}
            </div>
            {plan.notes && <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 10, lineHeight: 1.5 }}>{plan.notes}</div>}

            {/* тренеру главное — отдать план клиенту; до этого он жил только на экране тренера */}
            {!forClient && (
              <Button full style={{ marginTop: 12 }} disabled={sendingPlan || genLoading} onClick={() => void sendPlan()}>
                <Icon name="send" size={15} />
                {sendingPlan ? 'Отправляю…' : 'Отправить клиенту в Telegram'}
              </Button>
            )}
            {canGenerate && (
              <Button variant="surface" full style={{ marginTop: forClient ? 12 : 8 }} disabled={genLoading} onClick={() => setEditingPlan(plan)}>
                <Icon name="edit" size={15} />
                Изменить план
              </Button>
            )}
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              {canGenerate && (
                <Button variant="surface" full disabled={genLoading} onClick={generatePlan}>{genLoading ? '…' : (
                <>
                  <Icon name="refresh" size={15} />
                  Другой вариант
                </>
              )}</Button>
              )}
              <Button variant="surface" full onClick={() => { navigator.clipboard?.writeText(planToText(plan)).then(() => toast('План скопирован ✓'), () => toast('Не удалось скопировать')); }}>
                <Icon name="copy" size={15} />
                Скопировать
              </Button>
            </div>
          </>
        )}
      </div>

      <Sheet local open={!!editingPlan} onClose={() => { if (!savingPlan) setEditingPlan(null); }} title="План питания">
        {editingPlan && (
          <NutritionPlanEditor
            initial={editingPlan}
            auto={day?.autoTargets ?? null}
            coachTargets={day?.targetsSource === 'coach'}
            saving={savingPlan}
            onCancel={() => setEditingPlan(null)}
            onSave={(p, apply) => void savePlan(p, apply)}
          />
        )}
      </Sheet>

      {forClient && <FoodReviewSheet clientId={clientId} date={date} source={source} onClose={() => setSource(null)} />}
      {forClient && (
        <Sheet local open={logSheet} onClose={() => setLogSheet(false)} title="Записать еду">
          {/* в один тап: частая еда и «как вчера» — без фото и без лимита ИИ */}
          {forClient && isToday && quick && (quick.yesterday.length > 0 || quick.frequent.length > 0) && (
            <div style={{ marginBottom: 14 }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-dim)', margin: '0 2px 8px' }}>В один тап</div>
              <ScrollRow gap={8}>
                {quick.yesterday.map((y) => (
                  <button key={`y-${y.meal}`} onClick={() => void repeatYesterday(y)} disabled={!!quickBusy} style={quickChip}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                      <Icon name="refresh" size={14} /> {MEAL_RU[y.meal]} как вчера
                    </span>
                    <span className="mono" style={{ fontSize: 13, color: 'var(--text-mute)' }}>{y.kcal} ккал</span>
                  </button>
                ))}
                {quick.frequent.map((f) => (
                  <button key={`f-${f.name}`} onClick={() => void addFrequent(f)} disabled={!!quickBusy} aria-label={`Записать: ${f.name}`} style={quickChip}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, maxWidth: 170 }}>
                      <Icon name="plus" size={14} strokeWidth={2.4} />
                      <span style={{ overflowWrap: 'break-word', textAlign: 'left' }}>{f.name}</span>
                    </span>
                    <span className="mono" style={{ fontSize: 13, color: 'var(--text-mute)' }}>{f.grams ? `${f.grams} г · ` : ''}{f.kcal} ккал</span>
                  </button>
                ))}
              </ScrollRow>
            </div>
          )}
          <ListCard style={{ background: 'var(--surface-2)' }}>
            <ListRow first onClick={() => { setLogSheet(false); setSource({ kind: 'text' }); }}>
              <Icon name="edit" size={18} />
              <span style={{ display: 'flex', flexDirection: 'column' }}>
                <span style={{ fontWeight: 600 }}>Написать словами</span>
                <span style={{ fontSize: 14, color: 'var(--text-mute)' }}>«гречка с курицей, 300 г» — посчитаю сам</span>
              </span>
            </ListRow>
            <ListRow onClick={() => { setLogSheet(false); galleryRef.current?.click(); }}>
              <Icon name="camera" size={18} /> <span style={{ fontWeight: 600 }}>Фото из галереи</span>
            </ListRow>
            {/* еда в упаковке: КБЖУ с этикетки точнее любой оценки на глаз */}
            <ListRow onClick={() => { setLogSheet(false); labelRef.current?.click(); }}>
              <Icon name="doc" size={18} /> <span style={{ fontWeight: 600 }}>Этикетка упаковки</span>
            </ListRow>
            <ListRow onClick={() => { setLogSheet(false); setMealSlot(isToday ? mealSlotAt(new Date().getHours()) : 'lunch'); setAdding(true); }}>
              <Icon name="plus" size={18} />
              <span style={{ display: 'flex', flexDirection: 'column' }}>
                <span style={{ fontWeight: 600 }}>Вручную</span>
                <span style={{ fontSize: 14, color: 'var(--text-mute)' }}>название и калории, БЖУ — по желанию</span>
              </span>
            </ListRow>
          </ListCard>
        </Sheet>
      )}
      {viewPhoto && <PhotoView src={viewPhoto} onClose={() => setViewPhoto(null)} />}
    </PanelOrInline>
  );
}

const MEAL_RU_OF: Record<MealSlot, string> = { breakfast: 'завтраку', lunch: 'обеду', snack: 'перекусу', dinner: 'ужину' };

/** Фото тарелки на весь экран; закрывается тапом и кнопкой «назад» Telegram. */
function PhotoView({ src, onClose }: { src: string; onClose: () => void }) {
  useEffect(() => {
    backButton.show(onClose);
    return () => backButton.hide();
  }, [onClose]);
  return createPortal(
    <div
      role="dialog"
      aria-label="Фото тарелки"
      onClick={onClose}
      style={{ position: 'fixed', inset: 0, zIndex: 950, background: 'rgba(0,0,0,.88)', display: 'grid', placeItems: 'center', padding: 16, animation: 'fade-in .18s ease' }}
    >
      <img src={src} alt="Фото тарелки" style={{ maxWidth: '100%', maxHeight: '100%', borderRadius: 18, objectFit: 'contain' }} />
      <button
        onClick={onClose}
        aria-label="Закрыть"
        style={{ position: 'fixed', top: 'calc(14px + env(safe-area-inset-top, 0px))', right: 14, width: 44, height: 44, borderRadius: 999, border: 0, background: 'rgba(255,255,255,.14)', color: '#fff', display: 'grid', placeItems: 'center' }}
      >
        <Icon name="close" size={20} strokeWidth={2.2} />
      </button>
    </div>,
    document.body,
  );
}

const quickChip: React.CSSProperties = {
  display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 3, flexShrink: 0, padding: '10px 14px',
  borderRadius: 16, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text)', fontSize: 14, textAlign: 'left',
};

const WD_RU = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];

/** «2026-09-29» ± n дней — календарно, в полдень, чтобы переход на летнее время не сдвигал дату. */
function shiftDate(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString('en-CA');
}

function dayLabel(date: string, today: string): string {
  if (date === today) return 'Сегодня';
  if (date === shiftDate(today, -1)) return 'Вчера';
  return new Date(`${date}T12:00:00`).toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long' });
}

/**
 * Семь дней столбиками: высота — сколько съедено от нормы. Пустой день видно сразу —
 * это и есть главный вопрос дневника: «а я вообще записываю?».
 */
function WeekStrip({ week, target, selected, today, onPick, onPrev, onNext }: {
  week: Array<{ date: string; kcal: number }>;
  target: number;
  selected: string;
  today: string;
  onPick: (d: string) => void;
  onPrev: () => void;
  onNext?: () => void;
}) {
  if (!week.length) return null;
  const first = new Date(`${week[0]!.date}T12:00:00`);
  const last = new Date(`${week[week.length - 1]!.date}T12:00:00`);
  const range = first.getMonth() === last.getMonth()
    ? `${first.getDate()}–${last.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}`
    : `${first.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })} – ${last.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })}`;
  // стрелки недели — цель 44 px (было 36)
  const navBtn: React.CSSProperties = { width: 44, height: 44, borderRadius: 12, display: 'grid', placeItems: 'center', background: 'none', border: 0, color: 'var(--text-dim)' };
  return (
    <Card style={{ padding: '10px 10px 12px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
        <button onClick={onPrev} aria-label="Прошлая неделя" style={navBtn}>
          <span style={{ display: 'grid', transform: 'rotate(180deg)' }}><Icon name="chevron" size={18} /></span>
        </button>
        <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-dim)' }}>{range}</span>
        <button onClick={onNext} disabled={!onNext} aria-label="Следующая неделя" style={{ ...navBtn, opacity: onNext ? 1 : 0.3 }}>
          <Icon name="chevron" size={18} />
        </button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 4 }}>
        {week.map((d) => {
          const on = d.date === selected;
          const dt = new Date(`${d.date}T12:00:00`);
          const share = target > 0 ? Math.min(1, d.kcal / target) : 0;
          // съедено к норме — тушью, перебор больше 10% — тоном «устал»: видно без цифр
          const color = d.kcal > target * 1.1 ? 'var(--fatigued)' : 'var(--text)';
          return (
            <button
              key={d.date}
              onClick={() => onPick(d.date)}
              aria-label={`${dt.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })}: ${d.kcal} ккал`}
              aria-pressed={on}
              style={{
                display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5, padding: '6px 0 7px',
                borderRadius: 14, border: 0, minWidth: 0,
                background: on ? 'var(--text)' : 'transparent',
                color: on ? 'var(--bg)' : 'var(--text-dim)',
                transition: 'background .2s ease, color .2s ease',
              }}
            >
              <span style={{ fontSize: 12, fontWeight: 600, opacity: on ? 0.8 : 1 }}>{d.date === today ? 'Сег' : WD_RU[dt.getDay()]}</span>
              <span aria-hidden style={{ position: 'relative', width: 10, height: 34, borderRadius: 999, background: on ? 'color-mix(in srgb, var(--bg) 22%, transparent)' : 'var(--surface-2)', overflow: 'hidden' }}>
                <span style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '100%', background: on ? 'var(--bg)' : color, transformOrigin: 'bottom', transform: `scaleY(${Math.min(1, Math.max(0, share))})`, transition: 'transform .4s var(--ease-out)' }} />
              </span>
              <span className="mono" style={{ fontSize: 14, fontWeight: 600 }}>{dt.getDate()}</span>
            </button>
          );
        })}
      </div>
    </Card>
  );
}

/** Граммы из поля: пусто — undefined (не вписали), не число — NaN (ошибка ввода). */
function grams(v: string): number | undefined {
  const t = v.trim().replace(',', '.');
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : NaN;
}
/** «Б 30 · Ж 10 · У 45 г» — только если у приёма вписано хоть что-то из Б/Ж/У. */
function mealMacros(m: { protein?: number; fat?: number; carbs?: number }): string | null {
  const p = m.protein ?? 0, f = m.fat ?? 0, c = m.carbs ?? 0;
  return p + f + c > 0 ? `Б\u00a0${p} · Ж\u00a0${f} · У\u00a0${c}\u00a0г` : null;
}

function MacroPill({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div style={{ flex: 1, textAlign: 'center', padding: '8px 4px', borderRadius: 10, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
      <div className="mono" style={{ fontSize: 15, fontWeight: 650, color }}>{value}</div>
      <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>{label}, г</div>
    </div>
  );
}
function goalRu(goal: string): string {
  return goal === 'loss' ? 'снижение веса' : goal === 'gain' ? 'набор массы' : 'поддержание формы';
}
function planToText(plan: NutritionPlan): string {
  const lines = [`План питания · ${plan.targetKcal} ккал (Б${plan.protein}/Ж${plan.fat}/У${plan.carbs})`];
  for (const m of plan.meals) lines.push(`\n${m.name} ${m.time} — ${m.kcal} ккал\n${m.items.join(', ')}`);
  if (plan.notes) lines.push(`\n${plan.notes}`);
  return lines.join('\n');
}

/** БЖУ — одним цветом, тушью (Монохром): белки, жиры и углеводы различает подпись, а не цвет. */
export const MACRO_COLOR = { protein: 'var(--text)', fat: 'var(--text)', carbs: 'var(--text)' } as const;
export const MACRO_TEXT = MACRO_COLOR;

function Macro({ label, cur, target, color }: { label: string; cur: number; target: number; color: string }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ fontSize: 14, fontWeight: 600 }}>{label}</div>
      <div className="mono" style={{ fontSize: 13, color: 'var(--text-dim)', margin: '2px 0 6px', whiteSpace: 'nowrap' }}>{cur} / {target} г</div>
      <ProgressBar value={cur} max={target} color={color} />
    </div>
  );
}
