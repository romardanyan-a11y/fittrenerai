import { useEffect, useRef, useState } from 'react';
import { toInformal } from '@fit/domain';
import { GLOSSARY, glossaryTerm } from '@fit/shared/data';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, ListCard, Button } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';

/**
 * Словарик (таск 08, R11.2): слова из тренировки простыми словами. Открывается из «Я» → «Словарик»
 * и по «?» рядом с терминами в тренировке: `show('glossary', { term: 'reserve' })` — нужный термин
 * раскрыт и прокручен в видимую часть. Термины — packages/shared/src/data/glossary.ts.
 */
export function GlossaryPanel() {
  const { ctx, close, show } = useOverlay();
  const forClient = useApp((s) => s.viewRole === 'client');
  const say = (t: string) => (forClient ? toInformal(t) : t);
  const wanted = glossaryTerm(typeof ctx.term === 'string' ? ctx.term : null)?.id ?? null;
  const [openId, setOpenId] = useState<string | null>(wanted);
  const refs = useRef(new Map<string, HTMLElement>());

  useEffect(() => {
    if (!wanted) return;
    // панель выезжает с анимацией: прокручиваем к термину после неё
    const t = setTimeout(() => refs.current.get(wanted)?.scrollIntoView({ block: 'center' }), 260);
    return () => clearTimeout(t);
  }, [wanted]);

  return (
    <Panel open onClose={close} title="Словарик" subtitle="что значат слова в тренировке">
      <ListCard>
        {GLOSSARY.map((g, i) => {
          const open = openId === g.id;
          return (
            <div key={g.id} ref={(el) => { if (el) refs.current.set(g.id, el); }} style={{ borderTop: i ? '1px solid var(--line)' : undefined }}>
              <button
                onClick={() => setOpenId(open ? null : g.id)}
                aria-expanded={open}
                style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%', minHeight: 52, padding: '10px 16px', border: 0, background: 'transparent', color: 'var(--text)', textAlign: 'left' }}
              >
                <span style={{ flex: 1, minWidth: 0, fontWeight: 600, fontSize: 'var(--t-md)', overflowWrap: 'anywhere' }}>{g.term}</span>
                <Icon name="chevron" size={16} color="var(--text-mute)" style={{ transform: open ? 'rotate(90deg)' : undefined, transition: 'transform .2s' }} />
              </button>
              {open && (
                <div style={{ padding: '0 16px 14px' }}>
                  <p style={{ margin: 0, fontSize: 'var(--t-sm)', lineHeight: 1.55, color: 'var(--text-dim)' }}>{say(g.text)}</p>
                  {g.article && (
                    <Button variant="surface" style={{ marginTop: 10 }} onClick={() => show('articles', { articleId: g.article })}>
                      Читать подробнее
                    </Button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </ListCard>
    </Panel>
  );
}
