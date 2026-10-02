# Нарезка листа стальных знаков (ChatGPT, зелёный фон #00FF00) на отдельные WebP с альфой.
# python3 slice-glyphs.py <sheet.png> <out_dir> <digit_height_px>
import sys, json, os
from PIL import Image, ImageChops

sheet, out_dir, target_h = sys.argv[1], sys.argv[2], int(sys.argv[3])
os.makedirs(out_dir, exist_ok=True)
im = Image.open(sheet).convert('RGB')
W, H = im.size
r, g, b = im.split()
m = ImageChops.lighter(r, b)
d = ImageChops.subtract(g, m)  # «зелень» пикселя
alpha = d.point(lambda v: 255 if v < 36 else 0 if v > 140 else int(255 * (140 - v) / 104))
g2 = ImageChops.darker(g, ImageChops.add(m, Image.new('L', im.size, 6)))  # убрать зелёный ореол
rgba = Image.merge('RGBA', (r, g2, b, alpha))
solid = alpha.point(lambda v: 255 if v > 128 else 0)

def runs(proj, min_gap):
    out, start, gap = [], None, 0
    for i, v in enumerate(proj):
        if v:
            if start is None: start = i
            gap = 0; end = i
        elif start is not None:
            gap += 1
            if gap >= min_gap: out.append((start, end)); start = None; gap = 0
    if start is not None: out.append((start, end))
    return out

rows_proj = [1 if solid.crop((0, y, W, y + 1)).getbbox() else 0 for y in range(H)]
rows = runs(rows_proj, 30)
print('rows', rows)
glyphs = []
for (y0, y1) in rows:
    band = solid.crop((0, y0, W, y1 + 1))
    cols = [1 if band.crop((x, 0, x + 1, band.height)).getbbox() else 0 for x in range(W)]
    for (x0, x1) in runs(cols, 3):
        box = solid.crop((x0, y0, x1 + 1, y1 + 1)).getbbox()
        if not box: continue
        bx0, by0, bx1, by1 = box
        glyphs.append({'row': len([r for r in rows if r[0] < y0]), 'x0': x0 + bx0, 'y0': y0 + by0, 'x1': x0 + bx1, 'y1': y0 + by1})
row0 = [gl for gl in glyphs if gl['row'] == 0]
row1 = [gl for gl in glyphs if gl['row'] == 1]
print('counts', len(row0), len(row1))
chars0 = list('0123456789')
chars1 = [',', 'к', 'г', 'р', 'а', 'з', 'с']
if len(row0) != 10 or len(row1) != 7:
    print('UNEXPECTED COUNTS — проверь лист'); sys.exit(2)
def median(xs):
    xs = sorted(xs); return xs[len(xs) // 2]
hd = median([gl['y1'] - gl['y0'] for gl in row0])
base0 = median([gl['y1'] for gl in row0])
base1 = median([gl['y1'] for gl, c in zip(row1, chars1) if c not in (',', 'р')])
scale = target_h / hd
metrics = {}
for gl, c in list(zip(row0, chars0)) + list(zip(row1, chars1)):
    base = base0 if gl['row'] == 0 else base1
    pad = 3
    crop = rgba.crop((gl['x0'] - pad, gl['y0'] - pad, gl['x1'] + pad, gl['y1'] + pad))
    w = round(crop.width * scale); h = round(crop.height * scale)
    crop = crop.resize((w, h), Image.LANCZOS)
    name = c if c.isdigit() else {',': 'comma', 'к': 'k', 'г': 'g', 'р': 'r', 'а': 'a', 'з': 'z', 'с': 's'}[c]
    crop.save(os.path.join(out_dir, f'{name}.webp'), 'WEBP', quality=84, method=6)
    metrics[c] = {
        'file': name,
        'w': round(crop.width / target_h, 4),
        'h': round(crop.height / target_h, 4),
        # сколько картинки ниже базовой линии (в долях высоты цифры)
        'below': round(((gl['y1'] + pad) - base) * scale / target_h, 4),
    }
json.dump({'digitHeightPx': target_h, 'glyphs': metrics}, open(os.path.join(out_dir, 'metrics.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print(json.dumps(metrics, ensure_ascii=False)[:600])
