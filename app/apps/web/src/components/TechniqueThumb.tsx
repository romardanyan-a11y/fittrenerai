import React, { useState } from 'react';
import { gifUrl } from '../lib/media.js';

/** Exercise technique thumbnail with graceful fallback to an icon when the GIF is missing/broken. */
export function TechniqueThumb({
  mediaId,
  size = 52,
  radius = 12,
  icon = '🏋',
  badge,
}: {
  mediaId: string | null | undefined;
  size?: number;
  radius?: number;
  icon?: string;
  badge?: React.ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  const url = gifUrl(mediaId);
  const showImg = url && !failed;
  return (
    <div
      style={{
        position: 'relative',
        width: size,
        height: size,
        borderRadius: radius,
        overflow: 'hidden',
        background: 'var(--surface-2)',
        border: '1px solid var(--line)',
        display: 'grid',
        placeItems: 'center',
        flexShrink: 0,
      }}
    >
      {showImg ? (
        <img
          src={url}
          alt=""
          loading="lazy"
          onError={() => setFailed(true)}
          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
        />
      ) : (
        <span style={{ fontSize: size * 0.4, opacity: 0.6 }}>{icon}</span>
      )}
      {badge}
    </div>
  );
}
