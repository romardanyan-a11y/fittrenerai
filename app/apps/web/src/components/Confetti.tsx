/**
 * Разовый салют — чистый CSS, без зависимостей: личные рекорды в «Итоге», новое достижение.
 * Цвета — Монохром (04.11.2026): жёлтый (рекорд, награда) и тушь темы. Красного, синего и зелёного нет.
 * При «меньше движения» не рисуется.
 */
export function Confetti() {
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return null;
  const pieces = Array.from({ length: 40 }, (_, i) => i);
  const colors = ['var(--plate-yellow)', 'var(--text)', 'var(--plate-yellow)', 'var(--text-mute)'];
  return (
    <div style={{ position: 'fixed', top: 0, right: 0, bottom: 0, left: 0, pointerEvents: 'none', zIndex: 900, overflow: 'hidden' }} aria-hidden>
      <style>{`@keyframes cf-fall { 0% { transform: translateY(-6vh) rotate(0deg); opacity: 1; } 100% { transform: translateY(105vh) rotate(720deg); opacity: 0.4; } }`}</style>
      {pieces.map((i) => (
        <span
          key={i}
          style={{
            position: 'absolute',
            top: 0,
            left: `${(i * 137) % 100}%`,
            width: 7 + (i % 3) * 3,
            height: 10 + (i % 4) * 3,
            borderRadius: 2,
            background: colors[i % colors.length],
            animation: `cf-fall ${2.2 + (i % 5) * 0.35}s ease-in ${(i % 7) * 0.12}s 1 forwards`,
          }}
        />
      ))}
    </div>
  );
}
