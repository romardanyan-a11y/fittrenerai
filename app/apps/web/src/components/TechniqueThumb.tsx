import React, { useEffect, useState } from 'react';
import { frameUrls, thumbUrl, isSimilarMedia, mediaKind, videoTechniqueUrl } from '../lib/media.js';
import { Icon, type IconName } from './Icon.js';
import { xdbGifUrl, xdbEnabled, retryGif, XRAY_FILTER, XRAY_GROUND, XRAY_BLEND } from '../lib/exerciseArt.js';

/** Будет ли у превью картинка (видео, анимация или кадр) — то же правило, что внутри TechniqueThumb. */
export function hasTechniqueArt(mediaId: string | null | undefined, exerciseId?: string | null): boolean {
  if (mediaKind(mediaId) === 'video') return true;
  if (xdbGifUrl(mediaId, exerciseId)) return true;
  return !xdbEnabled() && !!thumbUrl(mediaId);
}

/**
 * Превью техники упражнения. У рисунков 2 кадра (старт/финиш) —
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
  label,
  bordered = true,
  exerciseId,
}: {
  mediaId: string | null | undefined;
  size?: number;
  radius?: number;
  icon?: IconName;
  badge?: React.ReactNode;
  animate?: boolean;
  /** подпись под иконкой, когда кадра нет: у трёх четвертей каталога медиа нет,
   *  и пустая плитка без подписи читается как поломка, а не как «фото нет» */
  label?: string;
  /** тянуться по ширине контейнера (квадрат) вместо фиксированных size×size —
   *  в сетке каталога фиксированные 140px не влезали в колонку на узких экранах */
  fluid?: boolean;
  /** своя рамка не нужна, когда кадр упирается в края карточки: получалась
   *  рамка в рамке, и сетка каталога выглядела рябой */
  bordered?: boolean;
  /** id упражнения каталога — по нему находится анимация ExerciseDB (lib/exerciseArt.ts) */
  exerciseId?: string | null;
}) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [frame, setFrame] = useState(0);
  // видео (своя съёмка / ИИ-генерация из своего бакета) — в приоритете над PD-кадрами
  const videoSrc = mediaKind(mediaId) === 'video' ? videoTechniqueUrl(mediaId) : null;
  // рисунок (Everkinetic или сделанный по фото): линии на фоне плитки (ek-art), без белого квадрата
  const drawing = mediaKind(mediaId) === 'drawing';
  // анимация ExerciseDB — только когда задан адрес картинок (см. lib/exerciseArt.ts)
  const gif = videoSrc ? null : xdbGifUrl(mediaId, exerciseId);
  // только «негатив»: при подключённых анимациях фото и рисунки не показываем — значок
  const urls = videoSrc ? [] : gif ? [gif] : xdbEnabled() ? []
    // по умолчанию — лёгкое статичное превью; анимацию просим явно (animate)
    : animate ? frameUrls(mediaId) : [thumbUrl(mediaId)].filter((u): u is string => !!u);
  const showImg = urls.length > 0 && !failed;
  const showVideo = !!videoSrc && !failed;
  // Кадр не от этого упражнения, а от его вариации — подписываем. Молчать нельзя:
  // тренер по картинке ставит технику. На плитках мельче 64px подпись не читается,
  // поэтому там её нет — зато она есть везде, где на технику реально смотрят.
  const similar = isSimilarMedia(mediaId) && showImg && loaded && (fluid || size >= 64);

  useEffect(() => {
    if (!animate || !showImg || urls.length < 2) return;
    const t = setInterval(() => setFrame((f) => (f === 0 ? 1 : 0)), 1100);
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
        background: (showImg || showVideo) && loaded
          ? gif ? XRAY_GROUND : drawing ? 'var(--raised)' : '#fff'
          // без кадра карточка выглядела пустой (а таких три четверти каталога):
          // рисуем плитку с мягким градиентом — сетка читается как оформленная,
          // а не как «картинки не загрузились»
          : 'radial-gradient(120% 100% at 50% 0%, var(--raised), var(--surface-2))',
        border: bordered ? '1px solid var(--line)' : 'none',
        display: 'grid',
        placeItems: 'center',
        flexShrink: 0,
      }}
    >
      {showVideo ? (
        <video
          src={videoSrc!}
          muted
          loop
          playsInline
          autoPlay
          preload="metadata"
          onLoadedData={() => setLoaded(true)}
          onError={() => setFailed(true)}
          style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, width: '100%', height: '100%', objectFit: 'cover' }}
        />
      ) : showImg ? (
        <>
          {/* оба кадра в DOM (прогреты), переключаем видимость — без мигания */}
          {urls.map((u, i) => (
            <img
              key={u}
              src={u}
              alt=""
              loading="lazy"
              onLoad={() => i === 0 && setLoaded(true)}
              onError={(e) => { if (i === 0 && !retryGif(e.currentTarget)) setFailed(true); }}
              className={gif ? 'frame-fade' : drawing ? 'ek-art frame-fade' : 'frame-fade'}
              style={{
                position: 'absolute',
                top: 0, right: 0, bottom: 0, left: 0,
                width: '100%',
                height: '100%',
                boxSizing: 'border-box',
                padding: gif ? '4%' : drawing ? '7%' : 0,
                objectFit: drawing || gif ? 'contain' : 'cover',
                opacity: frame === i ? 1 : 0,
                filter: gif ? XRAY_FILTER : undefined,
                mixBlendMode: gif ? XRAY_BLEND : undefined,
              }}
            />
          ))}
        </>
      ) : null}
      {((!showImg && !showVideo) || !loaded) && (
        <span style={{ color: 'var(--text-mute)', opacity: 0.75, display: 'grid', placeItems: 'center', gap: 6, padding: '0 6px' }}>
          <Icon name={icon} size={Math.round(size * 0.34)} strokeWidth={1.5} />
          {label && (
            <span style={{ fontSize: Math.max(9, Math.round(size * 0.085)), fontWeight: 700, textAlign: 'center', lineHeight: 1.15 }}>
              {label}
            </span>
          )}
        </span>
      )}
      {similar && (
        <span
          style={{
            position: 'absolute',
            left: 6,
            bottom: 6,
            padding: '2px 6px',
            borderRadius: 6,
            fontSize: 'var(--t-xs)',
            fontWeight: 700,
            letterSpacing: '0.02em',
            color: '#fff',
            background: 'rgba(0,0,0,.62)',
            pointerEvents: 'none',
          }}
        >
          похожее
        </span>
      )}
      {badge}
    </div>
  );
}
