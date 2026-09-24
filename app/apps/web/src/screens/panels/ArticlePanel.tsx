import { useState } from 'react';
import { ARTICLES, ARTICLE_CATEGORIES, type Article } from '@fit/shared/data';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Chip, ScrollRow } from '../../components/ui.js';
import { Icon, type IconName } from '../../components/Icon.js';

/** Свой цвет на тему: одинаковые плашки превращали список в однотонную ленту. */
const CATEGORY_COLOR: Record<string, string> = {
  'Тренировки': 'var(--volt-text)',
  'Питание': 'var(--ready)',
  'Восстановление': 'var(--partial)',
  'Мотивация': 'var(--fatigued)',
};
const categoryTint = (c: string) => CATEGORY_COLOR[c] ?? 'var(--volt)';
const CATEGORY_ICON: Record<string, IconName> = {
  'Тренировки': 'dumbbell',
  'Питание': 'apple',
  'Восстановление': 'sleep',
  'Мотивация': 'flame',
};
const categoryIcon = (c: string): IconName => CATEGORY_ICON[c] ?? 'book';

/** Плитка темы: цветной слой под иконкой — прозрачностью, без color-mix (старые webview). */
function TopicTile({ category, size = 44 }: { category: string; size?: number }) {
  return (
    <span style={{ position: 'relative', width: size, height: size, borderRadius: 12, flexShrink: 0, display: 'grid', placeItems: 'center', overflow: 'hidden', color: categoryTint(category) }}>
      <span aria-hidden style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, background: 'currentColor', opacity: 0.14 }} />
      <Icon name={categoryIcon(category)} size={Math.round(size * 0.46)} strokeWidth={2} />
    </span>
  );
}

/** Библиотека материалов: список с фильтром по теме и читалка статьи. */
export function ArticlePanel({ asTab }: { asTab?: boolean } = {}) {
  const { ctx, close } = useOverlay();
  const [openId, setOpenId] = useState<string | null>((ctx.articleId as string) ?? null);
  const [category, setCategory] = useState<string>('');

  const article = openId ? ARTICLES.find((a) => a.id === openId) ?? null : null;
  if (article) {
    return (
      <Panel
        open
        onClose={() => (asTab ? setOpenId(null) : close())}
        title={article.category}
        subtitle={`${article.minutes} мин чтения`}
        variant={asTab && !openId ? 'tab' : 'overlay'}
      >
        <ArticleBody article={article} onBack={() => setOpenId(null)} />
      </Panel>
    );
  }

  const list = category ? ARTICLES.filter((a) => a.category === category) : ARTICLES;
  return (
    <Panel open onClose={close} title="Полезное" subtitle="короткие материалы для клиентов" variant={asTab ? 'tab' : 'overlay'}>
      <ScrollRow style={{ marginBottom: 12 }}>
        <Chip label="Все" active={category === ''} onClick={() => setCategory('')} />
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
            <div style={{ position: 'relative', height: 108, color: categoryTint(a.category), overflow: 'hidden' }}>
              <span aria-hidden style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, background: 'currentColor', opacity: 0.12 }} />
              <span aria-hidden className="float-soft" style={{ position: 'absolute', right: 16, top: 14, opacity: 0.9 }}>
                <Icon name={categoryIcon(a.category)} size={64} strokeWidth={1.4} />
              </span>
              <span style={{ position: 'absolute', left: 14, bottom: 12, fontSize: 'var(--t-xs)', fontWeight: 800, textTransform: 'uppercase', letterSpacing: 1 }}>
                {a.category} · {a.minutes} мин
              </span>
            </div>
            <div style={{ padding: 14 }}>
              <div className="display" style={{ fontWeight: 800, fontSize: 18, lineHeight: 1.25, letterSpacing: '-0.01em' }}>{a.title}</div>
              <div style={{ fontSize: 13, color: 'var(--text-dim)', lineHeight: 1.5, marginTop: 6 }}>{a.lead}</div>
            </div>
          </Card>
        ) : (
          <Card key={a.id} onClick={() => setOpenId(a.id)} style={{ padding: 12, display: 'flex', gap: 12, alignItems: 'flex-start' }}>
            <TopicTile category={a.category} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 'var(--t-md)', lineHeight: 1.3, letterSpacing: '-0.01em' }}>{a.title}</div>
              <div
                style={{
                  fontSize: 12.5, color: 'var(--text-dim)', lineHeight: 1.45, marginTop: 4,
                  display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden',
                }}
              >
                {a.lead}
              </div>
              <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 5 }}>
                <span style={{ color: categoryTint(a.category), fontWeight: 700 }}>{a.category}</span> · {a.minutes} мин
              </div>
            </div>
          </Card>
        ))}
      </div>
    </Panel>
  );
}

/** Тело статьи: заголовки, абзацы, списки и врезки. */
export function ArticleBody({ article, onBack }: { article: Article; onBack?: () => void }) {
  return (
    <>
      {onBack && (
        <button
          onClick={onBack}
          style={{
            display: 'flex', alignItems: 'center', gap: 6, marginBottom: 12,
            fontSize: 13, fontWeight: 700, color: 'var(--text-mute)', background: 'none',
          }}
        >
          <Icon name="back" size={15} /> Все материалы
        </button>
      )}
      <h1
        className="display"
        style={{ fontSize: 23, fontWeight: 800, lineHeight: 1.22, letterSpacing: '-0.02em', margin: '0 0 10px' }}
      >
        {article.title}
      </h1>
      <div style={{ fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.55, marginBottom: 18 }}>{article.lead}</div>

      {article.body.map((b, i) => {
        if (b.type === 'h') {
          return (
            <h2 key={i} style={{ fontSize: 16, fontWeight: 800, margin: '20px 0 8px', letterSpacing: '-0.01em' }}>
              {b.text}
            </h2>
          );
        }
        if (b.type === 'list') {
          return (
            <ul key={i} style={{ margin: '4px 0 12px', paddingLeft: 0, listStyle: 'none' }}>
              {(b.items ?? []).map((it, j) => (
                <li key={j} style={{ display: 'flex', gap: 9, marginBottom: 8, fontSize: 14, lineHeight: 1.55 }}>
                  <span style={{ color: 'var(--volt-text)', flexShrink: 0, marginTop: 6 }}>
                    <span style={{ display: 'block', width: 5, height: 5, borderRadius: 3, background: 'currentColor' }} />
                  </span>
                  <span style={{ color: 'var(--text-dim)' }}>{it}</span>
                </li>
              ))}
            </ul>
          );
        }
        if (b.type === 'quote') {
          return (
            <Card key={i} accent="var(--volt)" style={{ margin: '14px 0', padding: '13px 14px' }}>
              <div style={{ fontSize: 14, fontWeight: 700, lineHeight: 1.45 }}>{b.text}</div>
            </Card>
          );
        }
        return (
          <p key={i} style={{ fontSize: 14, lineHeight: 1.62, color: 'var(--text-dim)', margin: '0 0 12px' }}>
            {b.text}
          </p>
        );
      })}
    </>
  );
}
