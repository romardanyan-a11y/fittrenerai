"""
Фото упражнений free-exercise-db → контурные рисунки в стиле Everkinetic.

Зачем: в каталоге жили три стиля картинок сразу — чёрно-белые рисунки,
цветные фото из зала с зеркалами и тренажёрами на фоне и пустые плитки.
Позу по фото перерисовывать фигуркой пробовали — ломается на упражнениях
лёжа. Здесь техника берётся с самого фото (значит, верная): фон убирается
моделью isnet (rembg), линии — XDoG, штрих утолщается под вес рисунков
Everkinetic, мелкие обрывки (перфорация стоек, блики) вычищаются. Кадрировать
по силуэту человека тоже пробовали: стойки всё равно рядом, а блины штанги
обрезаются — хуже. На выходе чёрные линии на прозрачном фоне — тема перекрашивает
их тем же CSS, что и Everkinetic (.ek-art).

Результат: public/exdraw/<id>/<0|1>.webp (лосслесс, до 400 px по большей стороне).
Повторный запуск пропускает готовое.

Запуск (из app/, окружение и модель — в .exdraw-work, он в .gitignore):
  python3 -m venv .exdraw-work/venv
  .exdraw-work/venv/bin/pip install "rembg[cpu]" opencv-python-headless pillow
  U2NET_HOME=.exdraw-work/u2net .exdraw-work/venv/bin/python apps/web/scripts/exdraw.py <ids.txt> [part parts]
ids.txt — id кадров free-exercise-db, по одному в строке.
"""
import os, sys, pathlib, urllib.request, urllib.parse, time
import numpy as np, cv2
from PIL import Image
from rembg import remove, new_session

HERE = pathlib.Path(__file__).resolve().parent
OUT = pathlib.Path(os.environ['EXDRAW_OUT']) if os.environ.get('EXDRAW_OUT') else HERE.parent / 'public' / 'exdraw'
CACHE = HERE.parent.parent.parent / '.exdraw-work' / 'cache'
MAX = 400

ids = [l.strip() for l in open(sys.argv[1]) if l.strip()]
part, parts = (int(sys.argv[2]), int(sys.argv[3])) if len(sys.argv) > 3 else (0, 1)
ids = ids[part::parts]
session = new_session('isnet-general-use')
CACHE.mkdir(parents=True, exist_ok=True)
OUT.mkdir(parents=True, exist_ok=True)


def xdog(gray, sigma=0.8, k=1.6, p=19, eps=-0.1, phi=10):
    g1 = cv2.GaussianBlur(gray, (0, 0), sigma)
    g2 = cv2.GaussianBlur(gray, (0, 0), sigma * k)
    d = ((1 + p) * g1 - p * g2) / 255.0
    return (np.where(d >= eps, 1.0, 1 + np.tanh(phi * (d - eps))) * 255).clip(0, 255).astype(np.uint8)


def fetch(pid: str, n: int) -> pathlib.Path:
    f = CACHE / f'{pid}_{n}.jpg'
    if not f.exists():
        path = f'yuhonas/free-exercise-db/main/exercises/{urllib.parse.quote(pid)}/{n}.jpg'
        # jsDelivr при частых запросах отвечает 403 — тогда берём с GitHub напрямую
        urls = [f'https://cdn.jsdelivr.net/gh/{path.replace("/main/", "@main/", 1)}', f'https://raw.githubusercontent.com/{path}']
        for attempt in range(6):
            try:
                with urllib.request.urlopen(urls[attempt % 2], timeout=60) as r:
                    f.write_bytes(r.read())
                break
            except Exception:
                if attempt == 5:
                    raise
                time.sleep(3)
    return f


def sketch(src: pathlib.Path) -> Image.Image:
    img = Image.open(src).convert('RGB')
    rgba = np.asarray(remove(img, session=session))
    alpha = rgba[..., 3].astype(np.float32) / 255
    gray = cv2.cvtColor(rgba[..., :3], cv2.COLOR_RGB2GRAY).astype(np.float32) * alpha + 255 * (1 - alpha)
    lines = xdog(gray)
    # контур силуэта: без него фигура теряется там, где фото светлое
    edge = cv2.morphologyEx((alpha > 0.5).astype(np.uint8) * 255, cv2.MORPH_GRADIENT, np.ones((3, 3), np.uint8))
    ink = (255 - np.minimum(lines, 255 - edge)).astype(np.uint8)
    ink = cv2.dilate(ink, np.ones((2, 2), np.uint8))
    ink[alpha < 0.2] = 0
    # мелкие обрывки (дырки перфорации, блики) — шум, а не рисунок
    n, lab, stats, _ = cv2.connectedComponentsWithStats((ink > 40).astype(np.uint8), connectivity=8)
    small = np.isin(lab, np.nonzero(stats[:, cv2.CC_STAT_AREA] < 30)[0])
    ink[small] = 0
    out = np.dstack([np.full_like(ink, 34)] * 3 + [ink])
    ys, xs = np.nonzero(ink > 40)
    if len(xs):
        pad = 12
        out = out[max(0, ys.min() - pad): ys.max() + pad, max(0, xs.min() - pad): xs.max() + pad]
    im = Image.fromarray(out)
    w, h = im.size
    s = min(1, MAX / max(w, h))
    return im.resize((max(1, int(w * s)), max(1, int(h * s))), Image.LANCZOS)


done = fail = 0
for i, pid in enumerate(ids):
    d = OUT / pid
    for n in (0, 1):
        dst = d / f'{n}.webp'
        if dst.exists():
            continue
        try:
            im = sketch(fetch(pid, n))
            d.mkdir(exist_ok=True)
            im.save(dst, format='WEBP', lossless=True, quality=100, method=6)
            done += 1
        except Exception as e:
            fail += 1
            print('FAIL', pid, n, e, flush=True)
    if i % 20 == 0:
        print(f'part {part}: {i + 1}/{len(ids)} done={done} fail={fail}', flush=True)
print(f'part {part} FINISHED done={done} fail={fail}', flush=True)
