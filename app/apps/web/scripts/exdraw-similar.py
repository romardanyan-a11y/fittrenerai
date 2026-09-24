"""
Упражнение без картинки → картинка самого похожего движения из каталога.

У ~550 упражнений каталога нет ни рисунка, ни фото. Gemini (через provod.ai,
~$0.13 за весь каталог) получает названия всех упражнений с картинкой и для
каждого «пустого» выбирает то же движение в том же положении тела с близким
снарядом — или null, если честно подходящего нет. В интерфейсе такая картинка
подписана «похожее» (mediaId с префиксом «~»).

Вход: census.json — [{id, nameRu, nameEn, mediaId}] по всем упражнениям базы.
Выход: packages/shared/src/data/similar-media-map.ts (id упражнения → mediaId).
Запуск из app/: ANTHROPIC_API_KEY=… python3 apps/web/scripts/exdraw-similar.py .exdraw-work/census.json
"""
import json, os, sys, time, pathlib, urllib.request

KEY = os.environ['ANTHROPIC_API_KEY']
rows = json.load(open(sys.argv[1]))
has = [r for r in rows if r['mediaId']]
none = [r for r in rows if not r['mediaId']]
media = {r['id']: r['mediaId'].lstrip('~') for r in has}
cand = '\n'.join(f"{r['id']}\t{r['nameEn']}\t{r['nameRu']}" for r in has)
PROMPT = """Ты подбираешь иллюстрацию техники для упражнений из фитнес-каталога.
Есть КАТАЛОГ упражнений, у которых есть картинка (id<TAB>english<TAB>русский):
{cand}

Для каждого упражнения из списка БЕЗ КАРТИНКИ выбери из каталога одно, чья картинка
честно подойдёт как «похожее движение»: то же движение (жим/тяга/присед/выпад/скручивание/растяжка
той же мышцы…), то же положение тела (стоя/сидя/лёжа на спине/на животе/в висе/в упоре) и
тот же или близкий снаряд. Если близкого нет — null. Лучше null, чем неверная техника.

Ответ — JSON-объект {{"<id без картинки>": "<id из каталога>" | null, ...}} для всех id ниже.
БЕЗ КАРТИНКИ:
{batch}"""

work = pathlib.Path(sys.argv[1]).with_name('similar.json')
out = json.loads(work.read_text()) if work.exists() else {}
todo = [r for r in none if r['id'] not in out]
for i in range(0, len(todo), 40):
    batch = todo[i:i + 40]
    text = PROMPT.format(cand=cand, batch='\n'.join(f"{r['id']}\t{r['nameEn']}\t{r['nameRu']}" for r in batch))
    body = {'model': 'gemini-2.5-flash', 'max_tokens': 8000, 'response_format': {'type': 'json_object'},
            'messages': [{'role': 'user', 'content': text}]}
    for attempt in range(3):
        try:
            req = urllib.request.Request('https://api.provod.ai/v1/chat/completions', json.dumps(body).encode(),
                                         {'Authorization': f'Bearer {KEY}', 'content-type': 'application/json'})
            with urllib.request.urlopen(req, timeout=300) as r:
                d = json.load(r)
            txt = d['choices'][0]['message']['content']
            res = json.loads(txt[txt.find('{'): txt.rfind('}') + 1])
            for r in batch:
                m = res.get(r['id'])
                out[r['id']] = m if m in media else None
            print(f'{i + len(batch)}/{len(todo)}', flush=True)
            break
        except Exception as e:
            print('retry', i, e, flush=True)
            time.sleep(5)
    work.write_text(json.dumps(out, ensure_ascii=False, indent=1))

# только упражнения общего каталога: свои упражнения тренеров в базах у всех разные
pairs = sorted((k, media[v]) for k, v in out.items() if v and k.split('_')[0] in ('ex', 'xdb', 'pd', 'ek'))
dst = pathlib.Path(__file__).resolve().parents[3] / 'packages/shared/src/data/similar-media-map.ts'
dst.write_text(
    '/**\n'
    ' * Картинка похожего движения для упражнений без своей: id упражнения → mediaId\n'
    ' * упражнения-образца. API отдаёт её с префиксом «~», интерфейс подписывает «похожее».\n'
    ' * Сгенерировано apps/web/scripts/exdraw-similar.py, руками не править.\n'
    ' */\n'
    'export const SIMILAR_MEDIA_MAP: Record<string, string> = {\n'
    + ''.join(f'  {json.dumps(k)}: {json.dumps(v)},\n' for k, v in pairs)
    + '};\n'
)
print('matched', len(pairs), 'of', len(out), '→', dst)
