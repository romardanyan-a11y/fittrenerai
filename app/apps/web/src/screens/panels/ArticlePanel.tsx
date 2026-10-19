import { useState } from 'react';
import { MATERIALS, ARTICLE_CATEGORIES, type Article } from '@fit/shared/data';
import { api } from '../../api/index.js';
import { errorText } from '../../lib/errors.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Chip, ScrollRow, Sheet, Button, EmptyState, Segmented } from '../../components/ui.js';
import { ClientPickList } from '../../components/ClientPicker.js';
import { Icon, type IconName } from '../../components/Icon.js';
import coverTraining from '../../assets/covers/training.webp';
import coverNutrition from '../../assets/covers/nutrition.webp';
import coverRecovery from '../../assets/covers/recovery.webp';
import coverMotivation from '../../assets/covers/motivation.webp';
import { toInformal, pluralRu } from '@fit/domain';

/** Свой цвет на тему: одинаковые плашки превращали список в однотонную ленту. */
const CATEGORY_COLOR: Record<string, string> = {
  'Тренировки': 'var(--text)',
  'Питание': 'var(--ready)',
  'Восстановление': 'var(--partial)',
  'Мотивация': 'var(--fatigued)',
};
const categoryTint = (c: string) => CATEGORY_COLOR[c] ?? 'var(--text-dim)';
const CATEGORY_ICON: Record<string, IconName> = {
  'Тренировки': 'dumbbell',
  'Питание': 'apple',
  'Восстановление': 'sleep',
  'Мотивация': 'flame',
};
const categoryIcon = (c: string): IconName => CATEGORY_ICON[c] ?? 'book';

/** Плитка темы: цветной слой под иконкой — прозрачностью, без color-mix (старые webview). */
/* обложки разделов — серия «мел и гриф» (сгенерированы в ChatGPT владельца, 09.10.2026):
   меловой фон, магнезия, блин цветом смысла раздела; предмет справа, слева — место под текст */
const COVER: Record<string, string> = {
  'Тренировки': coverTraining,
  'Питание': coverNutrition,
  'Восстановление': coverRecovery,
  'Мотивация': coverMotivation,
};

function TopicTile({ category, size = 56 }: { category: string; size?: number }) {
  const src = COVER[category];
  if (!src) {
    return (
      <span style={{ position: 'relative', width: size, height: size, borderRadius: 12, flexShrink: 0, display: 'grid', placeItems: 'center', overflow: 'hidden', color: categoryTint(category) }}>
        <span aria-hidden style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, background: 'currentColor', opacity: 0.14 }} />
        <Icon name={categoryIcon(category)} size={Math.round(size * 0.46)} strokeWidth={2} />
      </span>
    );
  }
  // миниатюра — правая часть обложки, где сам предмет
  return <img src={src} alt="" aria-hidden width={size} height={size} className="mat-thumb" style={{ width: size, height: size }} />;
}

/**
 * Библиотека материалов: список с фильтром по теме и читалка статьи.
 *
 * Открывают и тренер, и клиент, и тот, кто занимается сам (К6): тренеру это
 * «материалы для клиентов», которые можно отправить клиенту в Telegram (Н4),
 * остальным — просто почитать, без тренерских подписей.
 */
export function ArticlePanel({ asTab }: { asTab?: boolean } = {}) {
  const { ctx, close } = useOverlay();
  const forClient = useApp((s) => s.viewRole === 'client');
  const [openId, setOpenId] = useState<string | null>((ctx.articleId as string) ?? null);
  const [category, setCategory] = useState<string>('');
  const [picking, setPicking] = useState(false);

  const article = openId ? MATERIALS.find((a) => a.id === openId) ?? null : null;
  if (article) {
    return (
      <Panel
        open
        onClose={() => (asTab ? setOpenId(null) : close())}
        title={article.category}
        subtitle={`${article.minutes} мин чтения`}
        variant={asTab && !openId ? 'tab' : 'overlay'}
      >
        <ArticleBody
          article={article}
          onBack={() => setOpenId(null)}
          aside={!forClient && (
            <button
              onClick={() => setPicking(true)}
              style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 14, fontWeight: 600, color: 'var(--volt-text)', background: 'none' }}
            >
              <Icon name="send" size={15} /> Отправить
            </button>
          )}
        />
        {!forClient && (
          <>
            <Button full style={{ marginTop: 18 }} onClick={() => setPicking(true)}>
              <Icon name="send" size={16} />
              Отправить клиенту
            </Button>
            <SendArticleSheet open={picking} article={article} onClose={() => setPicking(false)} />
          </>
        )}
      </Panel>
    );
  }

  // «Протоколы» — пошаговые инструкции (разминка, сон, белок, разгрузка), их чаще шлют файлом
  const list = category === 'protocol' ? MATERIALS.filter((a) => a.kind === 'protocol')
    : category ? MATERIALS.filter((a) => a.category === category) : MATERIALS;
  return (
    <Panel
      open
      onClose={close}
      title="Полезное"
      subtitle={forClient ? 'короткие материалы о тренировках и питании' : 'короткие материалы для клиентов'}
      variant={asTab ? 'tab' : 'overlay'}
    >
      <ScrollRow style={{ marginBottom: 12 }}>
        <Chip label="Все" active={category === ''} onClick={() => setCategory('')} />
        <Chip label="Протоколы" active={category === 'protocol'} onClick={() => setCategory('protocol')} />
        {ARTICLE_CATEGORIES.map((c) => (
          <Chip key={c} label={c} active={category === c} onClick={() => setCategory(c)} />
        ))}
      </ScrollRow>

      {/* Первый материал — обложкой, остальные — строками с плиткой темы.
          Раньше все карточки были одинаковые, с цветной полосой слева: лента
          читалась как список тикетов, а не как подборка для чтения. */}
      <div key={category} className="stagger-in" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {list.map((a, i) => i === 0 ? (
          <Card key={a.id} onClick={() => setOpenId(a.id)} style={{ padding: 0, overflow: 'hidden' }}>
            <div className="mat-cover" style={{ position: 'relative', height: 148, color: categoryTint(a.category), overflow: 'hidden' }}>
              {COVER[a.category] ? (
                <img src={COVER[a.category]} alt="" aria-hidden className="mat-cover-img" />
              ) : (
                <span aria-hidden style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, background: 'currentColor', opacity: 0.12 }} />
              )}
              <span className="mat-cover-tag" style={{ position: 'absolute', left: 14, bottom: 12, fontSize: 'var(--t-xs)', fontWeight: 650 }}>
                {a.kind === 'protocol' ? 'Протокол · ' : ''}{a.category} · {a.minutes} мин
              </span>
            </div>
            <div style={{ padding: 14 }}>
              <div className="display" style={{ fontWeight: 650, fontSize: 18, lineHeight: 1.25, letterSpacing: '-0.01em' }}>{a.title}</div>
              <div style={{ fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.5, marginTop: 6 }}>{a.lead}</div>
            </div>
          </Card>
        ) : (
          <Card key={a.id} onClick={() => setOpenId(a.id)} style={{ padding: 12, display: 'flex', gap: 12, alignItems: 'flex-start' }}>
            <TopicTile category={a.category} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600, fontSize: 'var(--t-md)', lineHeight: 1.3, letterSpacing: '-0.01em' }}>{a.title}</div>
              {/* вступление статьи — превью, целиком статья открывается по нажатию */}
              <div
                data-clamp-ok
                style={{
                  fontSize: 13.5, color: 'var(--text-dim)', lineHeight: 1.45, marginTop: 4,
                  display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden',
                }}
              >
                {a.lead}
              </div>
              <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 5 }}>
                <span style={{ color: categoryTint(a.category), fontWeight: 600 }}>{a.kind === 'protocol' ? 'Протокол · ' : ''}{a.category}</span> · {a.minutes} мин
              </div>
            </div>
          </Card>
        ))}
      </div>
    </Panel>
  );
}

/**
 * «Кому отправить?» — тап по клиенту сразу шлёт ему статью в Telegram: заголовок,
 * анонс и кнопку, которая открывает её в приложении. Шторка не закрывается сама —
 * одну и ту же статью часто отдают нескольким клиентам подряд.
 */
function SendArticleSheet({ open, article, onClose }: { open: boolean; article: Article; onClose: () => void }) {
  const toast = useApp((s) => s.toast);
  const [sent, setSent] = useState<Record<string, boolean>>({});
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  // файлом PDF — по умолчанию (владелец 09.10.2026: «красивые pdf… прям в чат в телеге»)
  const [asPdf, setAsPdf] = useState(true);

  // Отметил, кому, — и одной кнопкой отправил. Раньше материал уходил сразу по касанию
  // строки: промах пальцем — и чужому клиенту в Telegram уже ничего не вернуть, а нескольким
  // сразу было не отправить (разбор 12.10.2026, «контроль и свобода»).
  const toggle = (id: string) => { if (!busy && !sent[id]) setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id])); };

  async function sendAll() {
    if (busy || !picked.length) return;
    setBusy(true);
    let ok = 0;
    let lastError: unknown = null;
    for (const id of picked) {
      try {
        await api.sendArticle(id, article.id, asPdf);
        setSent((x) => ({ ...x, [id]: true }));
        ok += 1;
      } catch (e) {
        lastError = e;
      }
    }
    setPicked([]);
    setBusy(false);
    if (ok) toast(`${asPdf ? 'PDF отправлен' : 'Ссылка отправлена'}: ${pluralRu(ok, 'клиенту', 'клиентам', 'клиентам')} ✓`);
    if (lastError) toast(errorText(lastError, 'Не всем удалось отправить'));
  }

  return (
    <Sheet local open={open} onClose={onClose} title="Кому отправить?">
      <Segmented
        value={asPdf ? 'pdf' : 'link'}
        onChange={(v) => setAsPdf(v === 'pdf')}
        options={[{ value: 'pdf', label: 'Файлом PDF' }, { value: 'link', label: 'Ссылкой' }]}
      />
      <div style={{ fontSize: 13.5, color: 'var(--text-mute)', lineHeight: 1.45, margin: '10px 0 12px' }}>
        {asPdf
          ? `«${article.title}» придёт в чат с ботом свёрстанным PDF — с вашим именем; клиент сохранит и откроет без интернета.`
          : `«${article.title}» придёт клиенту в Telegram — по кнопке откроется в приложении.`}
      </div>
      <ClientPickList
        onPick={toggle}
        trailing={(id) => (sent[id]
          ? <span style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--c-green-text)' }}>отправлено</span>
          : (
            // круг выбора: отмечен — тушью с галочкой (Ink Mark Rule)
            <span aria-hidden style={{ width: 24, height: 24, borderRadius: 999, display: 'grid', placeItems: 'center', background: picked.includes(id) ? 'var(--text)' : 'transparent', boxShadow: picked.includes(id) ? undefined : 'inset 0 0 0 1.5px var(--text-mute)', color: 'var(--bg)' }}>
              {picked.includes(id) && <Icon name="check" size={14} strokeWidth={3} />}
            </span>
          ))}
        empty={<EmptyState icon="users" title="Пока нет клиентов" description="Пригласите клиента — и материалы можно будет отправлять ему прямо в Telegram." />}
      />
      <Button full style={{ marginTop: 12 }} disabled={busy || !picked.length} onClick={() => void sendAll()}>
        <Icon name="send" size={16} />
        {busy ? 'Отправляю…' : picked.length ? `Отправить · ${pluralRu(picked.length, 'клиенту', 'клиентам', 'клиентам')}` : 'Отметьте, кому отправить'}
      </Button>
      <Button variant="surface" full style={{ marginTop: 8 }} onClick={onClose}>Готово</Button>
    </Sheet>
  );
}

/** Тело статьи: заголовки, абзацы, списки и врезки. */
export function ArticleBody({ article, onBack, aside }: { article: Article; onBack?: () => void; aside?: React.ReactNode }) {
  // клиенту и занимающемуся сам — на «ты», как всё приложение; тренер читает как есть (на «вы»
  // материал и уйдёт клиенту файлом PDF — письмо от тренера)
  const forClient = useApp((s) => s.viewRole === 'client');
  const say = (t: string) => (forClient ? toInformal(t) : t);
  return (
    <>
      {(onBack || aside) && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 12 }}>
          {onBack ? (
            <button
              onClick={onBack}
              style={{
                display: 'flex', alignItems: 'center', gap: 6,
                fontSize: 14, fontWeight: 600, color: 'var(--text-mute)', background: 'none',
              }}
            >
              <Icon name="back" size={15} /> Все материалы
            </button>
          ) : <span />}
          {aside}
        </div>
      )}
      {COVER[article.category] && (
        <img src={COVER[article.category]} alt="" aria-hidden className="mat-read-cover" />
      )}
      <h1
        className="display"
        style={{ fontSize: 22, fontWeight: 650, lineHeight: 1.22, letterSpacing: '-0.02em', margin: '0 0 10px' }}
      >
        {article.title}
      </h1>
      <div style={{ fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.55, marginBottom: 18 }}>{say(article.lead)}</div>

      {article.body.map((b, i) => {
        if (b.type === 'h') {
          return (
            <h2 key={i} style={{ fontSize: 16, fontWeight: 650, margin: '20px 0 8px', letterSpacing: '-0.01em' }}>
              {b.text}
            </h2>
          );
        }
        if (b.type === 'list') {
          return (
            <ul key={i} style={{ margin: '4px 0 12px', paddingLeft: 0, listStyle: 'none' }}>
              {(b.items ?? []).map((it, j) => (
                <li key={j} style={{ display: 'flex', gap: 9, marginBottom: 8, fontSize: 14, lineHeight: 1.55 }}>
                  <span style={{ color: 'var(--text-mute)', flexShrink: 0, marginTop: 6 }}>
                    <span style={{ display: 'block', width: 5, height: 5, borderRadius: 3, background: 'currentColor' }} />
                  </span>
                  <span style={{ color: 'var(--text-dim)' }}>{say(it)}</span>
                </li>
              ))}
            </ul>
          );
        }
        // шаги протокола — номерами в красных кругах, как в PDF
        if (b.type === 'steps') {
          return (
            <ol key={i} style={{ margin: '4px 0 12px', padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 10 }}>
              {(b.items ?? []).map((it, j) => (
                <li key={j} style={{ display: 'flex', gap: 10, fontSize: 14, lineHeight: 1.5 }}>
                  <span aria-hidden style={{ width: 24, height: 24, borderRadius: 999, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--plate-red)', color: '#fff', fontSize: 13.5, fontWeight: 650 }}>{j + 1}</span>
                  <span style={{ color: 'var(--text-dim)', paddingTop: 2 }}>{say(it)}</span>
                </li>
              ))}
            </ol>
          );
        }
        if (b.type === 'quote') {
          return (
            <Card key={i} style={{ margin: '14px 0', padding: '13px 14px' }}>
              <div style={{ fontSize: 14, fontWeight: 600, lineHeight: 1.45 }}>{say(b.text ?? '')}</div>
            </Card>
          );
        }
        return (
          <p key={i} style={{ fontSize: 14, lineHeight: 1.62, color: 'var(--text-dim)', margin: '0 0 12px' }}>
            {say(b.text ?? '')}
          </p>
        );
      })}
    </>
  );
}
