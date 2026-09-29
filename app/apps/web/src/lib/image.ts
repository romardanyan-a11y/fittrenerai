/**
 * Фото с телефона весит 3–8 МБ, а модели для подсчёта калорий хватает 1280 пикселей
 * по длинной стороне. Ужимаем на телефоне: отправка на слабой связи — секунда вместо
 * десяти, и сервер не упирается в лимит размера. Не вышло (редкий формат, старый
 * webview) — отдаём как есть, сервер сам скажет, если не подходит.
 */
export async function compressImage(file: Blob, maxSide = 1280, quality = 0.82): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = url;
    });
    const w0 = img.naturalWidth;
    const h0 = img.naturalHeight;
    if (!w0 || !h0) return file;
    const k = Math.min(1, maxSide / Math.max(w0, h0));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w0 * k);
    canvas.height = Math.round(h0 * k);
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    // поворот по EXIF браузеры применяют сами (image-orientation: from-image по умолчанию)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    return blob ?? file;
  } catch {
    return file;
  } finally {
    URL.revokeObjectURL(url);
  }
}
