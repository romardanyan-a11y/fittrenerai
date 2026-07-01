/**
 * Technique media URLs. In dev we pull GIFs from the hasaneyldrm dataset mirror (jsDelivr).
 * Dataset licence is non-commercial → in production these map to self-hosted
 * ExerciseTechniqueMedia. Always pair with onError fallback (README §Assets).
 */
const CDN = 'https://cdn.jsdelivr.net/gh/hasaneyldrm/exercises-dataset@main';

export function gifUrl(mediaId: string | null | undefined): string | null {
  if (!mediaId) return null;
  return `${CDN}/videos/${mediaId}.gif`;
}

export function imageUrl(mediaId: string | null | undefined): string | null {
  if (!mediaId) return null;
  return `${CDN}/images/${mediaId}.jpg`;
}
