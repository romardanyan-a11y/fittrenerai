import React, { useEffect, useState } from 'react';
import { frameUrls, thumbUrl } from '../lib/media.js';
import { Icon, type IconName } from './Icon.js';

/**
 * Exercise technique thumbnail. free-exercise-db даёт 2 кадра (старт/финиш) —
 * чередуем их, получается «живое» превью техники. Graceful fallback на иконку.
 */
export function TechniqueThumb({
  mediaId,
  size = 52,
  radius = 12,
  icon = 'dumbbell',
  badge,
  animate = false,
  fluid = false,
}: {
  mediaId: string | null | undefined;
  size?: number;
  radius?: number;
  icon?: IconName;
  badge?: React.ReactNode;
  animate?: boolean;
  /** тянуться по ширине контейнера (квадрат) вместо фиксированных size×size —
   *  в сетке каталога фиксированные 140px не влезали в колонку на узких экранах */
  fluid?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [frame, setFrame] = useState(0);
  // по умолчанию — лёгкое статичное превью; анимацию просим явно (animate)
  const urls = animate ? frameUrls(mediaId) : [thumbUrl(mediaId)].filter((u): u is string => !!u);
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
        width: fluid ? '100%' : size,
        height: fluid ? 'auto' : size,
        aspectRatio: fluid ? '1 / 1' : undefined,
        borderRadius: radius,
        overflow: 'hidden',
        // белый фон только под загруженным кадром: пока гифка едет, белый квадрат
        // читается как «упражнение не отображается» — держим иконку на фоне приложения
        background: showImg && loaded ? '#fff' : 'var(--surface-2)',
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
              onLoad={() => i === 0 && setLoaded(true)}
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
      ) : null}
      {(!showImg || !loaded) && (
        <span style={{ color: 'var(--text-mute)', opacity: 0.7, display: 'grid', placeItems: 'center' }}>
          <Icon name={icon} size={Math.round(size * 0.42)} />
        </span>
      )}
      {badge}
    </div>
  );
}
