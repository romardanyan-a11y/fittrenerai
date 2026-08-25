import React, { useRef, useState } from 'react';
import { haptics } from '../platform/telegram.js';
import { Icon } from './Icon.js';

const REVEAL_PX = 64; // ширина открывающейся кнопки удаления
const COMMIT_PX = 140; // резкий свайп дальше этого — удаляем сразу (fling-to-delete)

/**
 * Свайп влево открывает кнопку «Удалить» — компактнее, чем постоянная 6-я
 * колонка в и без того плотном ряду подхода (степперы веса/повторов уже
 * занимают большую часть ширины экрана).
 */
export function SwipeToDelete({ onDelete, children }: { onDelete: () => void; children: React.ReactNode }) {
  const [dragX, setDragX] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const dragging = useRef(false);
  const startX = useRef(0);
  const startedRevealed = useRef(false);

  function onDown(e: React.PointerEvent) {
    dragging.current = true;
    startX.current = e.clientX;
    startedRevealed.current = revealed;
  }
  function onMove(e: React.PointerEvent) {
    if (!dragging.current) return;
    const delta = e.clientX - startX.current + (startedRevealed.current ? -REVEAL_PX : 0);
    setDragX(Math.max(-COMMIT_PX - 20, Math.min(0, delta)));
  }
  function onUp() {
    if (!dragging.current) return;
    dragging.current = false;
    if (dragX <= -COMMIT_PX) {
      haptics.impact('medium');
      onDelete();
      return;
    }
    if (dragX <= -REVEAL_PX / 2) {
      setRevealed(true);
      setDragX(-REVEAL_PX);
      haptics.selection();
    } else {
      setRevealed(false);
      setDragX(0);
    }
  }

  return (
    <div style={{ position: 'relative', overflow: 'hidden', borderRadius: 10 }}>
      <button
        onClick={() => { haptics.impact('medium'); onDelete(); }}
        style={{
          position: 'absolute', right: 0, top: 0, bottom: 0, width: REVEAL_PX,
          background: 'var(--fatigued)', color: '#fff',
          border: 'none', display: revealed || dragX < 0 ? 'grid' : 'none', placeItems: 'center',
        }}
        aria-label="Удалить"
      >
        <Icon name="trash" size={19} strokeWidth={2} />
      </button>
      <div
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onClick={(e) => { if (revealed) { e.stopPropagation(); setRevealed(false); setDragX(0); } }}
        style={{
          transform: `translateX(${dragX}px)`,
          transition: dragging.current ? 'none' : 'transform .2s ease',
          touchAction: 'pan-y',
        }}
      >
        {children}
      </div>
    </div>
  );
}
