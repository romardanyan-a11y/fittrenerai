import { useLayoutEffect, useRef, useState } from 'react';
import type React from 'react';
import { pluralRu } from '@fit/domain';
import { Icon } from './Icon.js';
import { haptics } from '../platform/telegram.js';

/**
 * Одно дело за раз (разбор Codex 09.10.2026, выбор владельца «меньше кнопок»): из баннеров
 * перед тренировкой дня — пропущенная, забытая, пауза, переезд бота — виден первый по
 * важности (порядок детей — порядок важности), остальные — строкой «Ещё 2 дела».
 * Сами карточки решают, показываться ли (null — не в счёт): считаем то, что попало в DOM.
 */
export function Notices({ children, label = ['дело', 'дела', 'дел'] }: { children: React.ReactNode; label?: [string, string, string] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(0);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const sync = () => setCount(el.children.length);
    sync();
    const mo = new MutationObserver(sync);
    mo.observe(el, { childList: true });
    return () => mo.disconnect();
  }, []);
  const more = count - 1;
  return (
    <>
      <div ref={ref} className={open ? 'notices' : 'notices collapsed'}>{children}</div>
      {more > 0 && (
        <button type="button" className="notices-more" aria-expanded={open} onClick={() => { haptics.selection(); setOpen(!open); }}>
          {open ? 'Свернуть' : `Ещё ${pluralRu(more, ...label)}`}
          <Icon name="chevron" size={15} style={{ transform: open ? 'rotate(-90deg)' : 'rotate(90deg)' }} />
        </button>
      )}
    </>
  );
}
