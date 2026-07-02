import React, { useEffect, useState } from 'react';
import { frameUrls } from '../lib/media.js';

/**
 * Exercise technique thumbnail. free-exercise-db даёт 2 кадра (старт/финиш) —
 * чередуем их, получается «живое» превью техники. Graceful fallback на иконку.
 */
export function TechniqueThumb({
  mediaId,
  size = 52,
  radius = 12,
  icon = '🏋',
  badge,
  animate = true,
}: {
  mediaId: string | null | undefined;
  size?: number;
  radius?: number;
  icon?: string;
  badge?: React.ReactNode;
  animate?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const [frame, setFrame] = useState(0);
  const urls = frameUrls(mediaId);
  const showImg = urls.length > 0 && !failed;

  useEffect(() => {
    if (!animate || !showImg || urls.length < 2) return;
    const t = setInterval(() => setFrame((f) => (f === 0 ? 1 : 0)), 900);
    return () => clearInterval(t);
  }, [animate, showImg, urls.length]);

  return (
    <div
      style={{
        position: 'relative',
        width: size,
        height: size,
        borderRadius: radius,
        overflow: 'hidden',
        background: '#fff', // кадры датасета на белом фоне
        border: '1px solid var(--line)',
        display: 'grid',
        placeItems: 'center',
        flexShrink: 0,
      }}
    >
      {showImg ? (
        <>
          {/* оба кадра в DOM (прогреты), переключаем видимость — без мигания */}
          {urls.map((u, i) => (
            <img
              key={u}
              src={u}
              alt=""
              loading="lazy"
              onError={() => i === 0 && setFailed(true)}
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                opacity: frame === i ? 1 : 0,
                transition: 'opacity .25s ease',
              }}
            />
          ))}
        </>
      ) : (
        <span style={{ fontSize: size * 0.4, opacity: 0.6 }}>{icon}</span>
      )}
      {badge}
    </div>
  );
}
