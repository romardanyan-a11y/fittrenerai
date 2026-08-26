import { useState } from 'react';
import { ARTICLES, ARTICLE_CATEGORIES, type Article } from '@fit/shared/data';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Chip, Pill, ScrollRow } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';

/** Свой цвет на тему: одинаковые плашки превращали список в однотонную ленту. */
const CATEGORY_COLOR: Record<string, string> = {
  'Тренировки': 'var(--volt-text)',
  'Питание': 'var(--ready)',
  'Восстановление': 'var(--partial)',
  'Мотивация': 'var(--fatigued)',
};
const categoryTint = (c: string) => CATEGORY_COLOR[c] ?? 'var(--volt)';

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

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {list.map((a) => (
          <Card key={a.id} onClick={() => setOpenId(a.id)} accent={categoryTint(a.category)} style={{ padding: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 7 }}>
              <Pill color={categoryTint(a.category)}>{a.category}</Pill>
              <span style={{ fontSize: 11, color: 'var(--text-mute)' }}>{a.minutes} мин</span>
            </div>
            <div style={{ fontWeight: 700, fontSize: 15, lineHeight: 1.3, letterSpacing: '-0.01em' }}>{a.title}</div>
            <div style={{ fontSize: 12.5, color: 'var(--text-dim)', lineHeight: 1.5, marginTop: 6 }}>{a.lead}</div>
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
