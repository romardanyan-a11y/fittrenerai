# Нарезка листа меток тушью (ChatGPT, зелёный фон #00FF00) на маски: белый цвет + альфа.
# Ряд 1 — черты счёта «/», ряд 2 — короткие штрихи «–».
# python3 slice-marks.py <sheet.png> <out_dir>
import sys, json, os
from PIL import Image, ImageChops

sheet, out_dir = sys.argv[1], sys.argv[2]
os.makedirs(out_dir, exist_ok=True)
im = Image.open(sheet).convert('RGB')
W, H = im.size
r, g, b = im.split()
m = ImageChops.lighter(r, b)
d = ImageChops.subtract(g, m)  # «зелень» пикселя
alpha = d.point(lambda v: 255 if v < 36 else 0 if v > 140 else int(255 * (140 - v) / 104))
# тушь тёмная: где краска светлее (сухая кисть просвечивает) — альфа слабее
lum = ImageChops.lighter(r, b)
ink = ImageChops.multiply(alpha, lum.point(lambda v: 255 if v < 70 else max(0, int(255 * (200 - v) / 130))))
solid = alpha.point(lambda v: 255 if v > 128 else 0)

def runs(proj, min_gap):
    out, start, gap, end = [], None, 0, 0
    for i, v in enumerate(proj):
        if v:
            if start is None: start = i
            gap = 0; end = i
        elif start is not None:
            gap += 1
            if gap >= min_gap: out.append((start, end)); start = None; gap = 0
    if start is not None: out.append((start, end))
    return out

rows = runs([1 if solid.crop((0, y, W, y + 1)).getbbox() else 0 for y in range(H)], 30)
print('rows', rows)
if len(rows) != 2: print('UNEXPECTED ROWS'); sys.exit(2)
meta = {}
for kind, (y0, y1), target in (('tally', rows[0], ('h', 160)), ('dash', rows[1], ('w', 120))):
    band = solid.crop((0, y0, W, y1 + 1))
    cols = [1 if band.crop((x, 0, x + 1, band.height)).getbbox() else 0 for x in range(W)]
    marks = []
    for (x0, x1) in runs(cols, 12):
        box = solid.crop((x0, y0, x1 + 1, y1 + 1)).getbbox()
        if not box or (box[2] - box[0]) * (box[3] - box[1]) < 400: continue  # брызги
        marks.append((x0 + box[0], y0 + box[1], x0 + box[2], y0 + box[3]))
    print(kind, len(marks))
    if len(marks) < 5: print('TOO FEW', kind); sys.exit(2)
    meta[kind] = []
    for i, (a0, b0, a1, b1) in enumerate(marks, 1):
        pad = 4
        a = ink.crop((a0 - pad, b0 - pad, a1 + pad, b1 + pad))
        k = target[1] / (a.height if target[0] == 'h' else a.width)
        a = a.resize((max(1, round(a.width * k)), max(1, round(a.height * k))), Image.LANCZOS)
        white = Image.new('L', a.size, 255)
        out = Image.merge('RGBA', (white, white, white, a))
        name = f'{kind}-{i}'
        out.save(os.path.join(out_dir, name + '.webp'), 'WEBP', quality=90, method=6)
        meta[kind].append({'file': name, 'aspect': round(a.width / a.height, 4)})
json.dump(meta, open(os.path.join(out_dir, 'marks.json'), 'w'), indent=1)
print(json.dumps(meta)[:400])
