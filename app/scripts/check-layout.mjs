/**
 * Проверка вёрстки: обходит экраны в браузере и ищет то, что вылезло за края.
 *
 * Зачем: именно так нашёлся баг, из-за которого на экране тренировки кнопка
 * «отметить подход» уезжала за правый край — глазами по одному экрану это ловится
 * плохо, особенно на ширинах, которых нет под рукой.
 *
 * Что считается проблемой:
 *   viewport — элемент правым краем выходит за окно;
 *   clipped  — у блока есть горизонтальное переполнение, но прокрутки нет,
 *              то есть часть содержимого просто недоступна;
 *   cut      — надпись обрезана многоточием или по строкам (line-clamp). Владелец
 *              06.10.2026: приложение — для телефона, надписи должно быть видно до
 *              конца. Превью длинного текста, который открывается целиком по нажатию
 *              (сообщение тренера, статья), помечается data-clamp-ok.
 * Ряды, которые прокручиваются по горизонтали намеренно (чипы, дни), пропускаются.
 *
 * Запуск:
 *   pnpm dev:web            # в соседнем терминале, MOCK-режим
 *   node scripts/check-layout.mjs            # 320, 360, 390, 420
 *   node scripts/check-layout.mjs 360        # только одна ширина
 *
 * Код возврата 1, если найдена хотя бы одна проблема — годится для CI.
 */
let chromium;
for (const source of ['playwright', process.env.PLAYWRIGHT_MODULE].filter(Boolean)) {
  try {
    const mod = await import(source);
    // при импорте по пути к файлу именованных экспортов нет — playwright отдаёт всё
    // через default; раньше проверка из-за этого «не находила» установленный браузер
    chromium = mod.chromium ?? mod.default?.chromium;
    if (chromium) break;
  } catch {
    /* пробуем следующий источник */
  }
}
if (!chromium) {
  console.error(
    'Нужен playwright. Проще всего: cd app && pnpm add -D playwright\n' +
      'Если он стоит глобально — путь к модулю передайте через PLAYWRIGHT_MODULE,\n' +
      'а путь к браузеру (если он не рядом) — через PLAYWRIGHT_CHROMIUM.',
  );
  process.exit(2);
}

const BASE = process.env.CHECK_LAYOUT_URL ?? 'http://127.0.0.1:5173';
const WIDTHS = process.argv.slice(2).map(Number).filter(Boolean);
const CHROME = process.env.PLAYWRIGHT_CHROMIUM ?? undefined;

/** Без запущенного dev-сервера проверка молча «проходила» — это ложное «чисто». */
async function requireServer(base) {
  try {
    const res = await fetch(base, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(String(res.status));
  } catch (e) {
    console.error(`Не отвечает ${base} — запустите dev-сервер: pnpm dev:web`);
    process.exit(2);
  }
}
await requireServer(BASE);


/** [маршрут, подписи кнопок, которые надо нажать по очереди после загрузки] */
const SCREENS = [
  ['/today', null],
  // переезд на новый адрес бота — плашка «Подключить» под приветствием (демо: ?botmove)
  ['/today?botmove=1', null],
  // отчёт за неделю: тренеру — прочитать и ответить, клиенту — заполнить (демо: ?reportday).
  // Тренеру отчёт — поводом в «Нужно внимание» (у Анны первым «Поздравить») и строкой в карточке
  ['/clients/cl_anna', 'Отчёт за неделю ждёт ответа'],
  ['/me?reportday=1', 'Заполнить'],
  // «Сделали тренировку»: тап по строке — разбор тренировки, там же пара слов клиенту
  ['/today', 'Разбор тренировки: Анна Соколова'],
  ['/today', 'Разбор тренировки: Анна Соколова', 'Написать ещё'],
  ['/clients', null],
  ['/schedule', null],
  // база упражнений — больше не вкладка: у тренера в «Я», у клиента — в «Плане»
  ['/profile', 'База упражнений'],
  ['/profile', null],
  ['/me', null],
  ['/me/program', null],
  ['/me/progress', null],
  // «Питание» — вкладкой: неделя, приёмы пищи, счётчик калорий по тексту и ручная запись
  ['/me/nutrition', null],
  ['/me/program', 'Упражнения'],
  ['/me/profile', null],
  // анкета клиента — одной страницей (раньше правка перезапускала мастер первого входа)
  ['/me/profile', 'Моя анкета'],
  // переписка с тренером: кнопка в шапке главной клиента (вкладка «Чат» у тренера — ниже)
  ['/me', 'Переписка с тренером'],
  ['/group-workout', null],
  ['/clients/cl_anna', null],
  ['/clients/cl_anna/workout', null],
  ['/profile', 'Тариф и оплата'],
  // статистика владельца (в демо её видит тренер)
  ['/admin', null],
  ['/admin', 'Ирина Волкова'],
  ['/profile', 'Мой бизнес'],
  // рассылка и приглашение клиента живут только на «Клиентах» (из «Я» убраны как дубли)
  ['/clients', 'Рассылка'],
  ['/clients', 'Добавить клиента'],
  ['/profile', 'Своя тренировка'],
  ['/profile', 'Полезные материалы'],
  // материал — нескольким клиентам сразу: отметить и одна кнопка «Отправить · N клиентам»
  ['/profile', 'Полезные материалы', 'Неделя разгрузки', 'Отправить клиенту'],
  // плитки «Программа» больше нет — клик попадает в карточку программы
  ['/clients/cl_anna', 'Программа'],
  // разделы карточки клиента — вкладками; фото и замеры живут внутри «Прогресса»
  ['/clients/cl_anna', 'Чат'],
  ['/clients/cl_anna', 'Прогресс'],
  ['/clients/cl_anna', 'Прогресс', 'Тело'],
  ['/clients/cl_anna', 'Прогресс', 'Фото'],
  ['/clients/cl_anna', 'Прогресс', 'Подробнее', 'Калькулятор максимума'],
  // готовность по мышцам цифрами — по строке под картой (был переключатель «Анатомия / Сетка зон»)
  ['/clients/cl_anna', 'Прогресс', 'Цифрами по мышцам'],
  // прогресс по каждому упражнению: шторка с графиком и калькулятором по последнему подходу
  ['/clients/cl_anna', 'Прогресс', 'Жим лёжа'],
  ['/clients/cl_anna', 'Питание'],
  // формат занятий и анкета — строками «Ведения клиента», за «Ещё о клиенте» (08.10.2026)
  ['/clients/cl_anna', 'Ещё о клиенте', 'Формат занятий'],
  // анкета — строкой «Ведения клиента» (была чипом «Анкета клиента» в шапке)
  ['/clients/cl_mikhail', 'Ещё о клиенте', 'Анкета'],
  // тренер комментирует обед клиента (у Анны в демо обед записан по фото)
  ['/clients/cl_anna', 'Питание', 'Изменить комментарий к обеду'],
  ['/clients/cl_anna', 'Питание', 'Фото тарелки крупно'],
  // план питания руками: нормы, приёмы пищи, комментарий клиенту
  ['/clients/cl_anna?tab=nutrition', 'или составить вручную'],
  ['/clients/cl_anna', 'Прогресс', 'Отчёт о прогрессе'],
  // перенос тренировок из дневника, Excel, других приложений: текст, файл, фото
  ['/clients/cl_anna', 'Прогресс', 'Подробнее', 'Перенести прошлые тренировки'],
  ['/clients/cl_anna', 'Прогресс', 'Подробнее', 'Перенести прошлые тренировки', 'Файл'],
  ['/clients/cl_anna', 'Прогресс', 'Подробнее', 'Перенести прошлые тренировки', 'Фото'],
  ['/clients/cl_mikhail', 'Программа', 'Перенести свою'],
  // редкие способы начать (ИИ, своя, шаблон) — шторкой «Другая тренировка» у кнопки старта
  ['/clients/cl_anna', 'Другая тренировка'],
  // случайно начатая тренировка: шторка выхода «Подходов пока нет» с красной «Отменить»
  ['!/clients/cl_anna/workout', 'Закрыть тренировку'],
  ['/clients/cl_anna/workout', 'Действия с тренировкой'],
  ['/clients/cl_anna/workout', 'Голосом'],
  // самочувствие дня: у Михаила в демо «плохо спал» — веса снижены, плашка с «Как в плане»
  ['!/clients/cl_mikhail/workout?tpl=tpl_upper', null],
  ['!/clients/cl_mikhail/workout?tpl=tpl_upper', 'Как в плане'],
  // меню «⋯» упражнения в листе: замена, видео, суперсет, техника
  ['/clients/cl_anna/workout', 'Действия с упражнением'],
  // запись «Тренировка» в полосе «Сегодня» — начать сессию из расписания (полоса переехала с «Клиентов»)
  ['/today', 'Тренировка'],
  // меню красной кнопки у тренера (без начатой тренировки — иначе на кнопке таймер)
  ['!/today', 'Быстрые действия'],
  // «Календарь телефона» — только в расписании (из «Я» убран как дубль)
  ['/schedule', 'Добавить расписание в календарь телефона'],
  // расписание — неделя по дням, запись клиента шторкой по «+»
  ['/schedule', 'Записать клиента'],
  ['/schedule', 'Следующая неделя'],
  // вид расписания — «Сетка» (неделя карточками дней, по умолчанию), «Список», «День»
  // (вид запоминается — поэтому запись открываем, сначала выбрав «Сетку»)
  ['/schedule', 'Сетка', 'Запись'],
  ['/schedule', 'Список'],
  ['/schedule', 'День'],
  // карточка клиента с анкетой (у Михаила в демо анкета заполнена)
  ['/clients/cl_mikhail', null],
  // последним: режим зала запоминается и дальше открывался бы на экране тренировки сам
  // крупный вид подхода — из меню «⋯» (облик «Воздух», 19.10.2026)
  ['/clients/cl_anna/workout', 'Действия с тренировкой', 'Крупно по подходу'],
  ['/clients/cl_anna', 'Пакет'],
  // ИИ-генератор: тренировка и программа (кнопки-карточки подписаны через aria-label)
  // вход в генератор на карточке клиента один — кнопка совета «Сегодня лучше всего»
  ['/clients/cl_mikhail', 'Собрать тренировку на эти группы'],
  ['/clients/cl_mikhail', 'Собрать тренировку на эти группы', 'Программа на любой срок'],
  // мастер программы по шагам: нагрузка (отдых, отказ, темп) → циклы → упражнения → силовые → готово
  ['/clients/cl_mikhail', 'Собрать тренировку на эти группы', 'Программа на любой срок', 'Дальше'],
  ['/clients/cl_mikhail', 'Собрать тренировку на эти группы', 'Программа на любой срок', 'Дальше', 'Дальше', 'Блоки'],
  ['/clients/cl_mikhail', 'Собрать тренировку на эти группы', 'Программа на любой срок', 'Дальше', 'Дальше', 'Дальше'],
  ['/clients/cl_mikhail', 'Собрать тренировку на эти группы', 'Программа на любой срок', 'Дальше', 'Дальше', 'Дальше', 'Дальше'],
  ['/clients/cl_mikhail', 'Собрать тренировку на эти группы', 'Программа на любой срок', 'Дальше', 'Дальше', 'Блоки', 'Дальше', 'Дальше', 'Составить на'],
  ['/clients/cl_anna', 'Прогресс', 'Подробнее', 'Изменить силовые'],
  // свои упражнения в силовых: шторка «Какие упражнения показывать» со списком и отметками
  ['/clients/cl_anna', 'Прогресс', 'Подробнее', 'Добавить свои упражнения'],
  // правка данных клиента — карандашом у имени
  ['/clients/cl_anna', 'Изменить данные клиента'],
  // занимающийся сам — последними: режим демо из ?mock= запоминается до конца этой ширины
  // ИИ-тренер: пустой чат и чат с ответом (чип на главной сразу задаёт вопрос)
  // анкета первого входа (по вопросу на экран). Короткая по умолчанию: цель, опыт, место, тело,
  // что беспокоит, привычки → итог; остальное — «Рассказать подробнее» на итоге
  ['/?mock=guest', 'Занимаюсь сам', 'Начать', 'Набор массы', 'Новичок', 'Дом'],
  ['/?mock=guest', 'Занимаюсь сам', 'Начать', 'Сила', 'Средний', 'Зал', 'Дальше', 'Мужчина', 'Дальше', 'Дальше', 'Дальше', 'Колени', 'Дальше'],
  ['/?mock=guest', 'Занимаюсь сам', 'Начать', 'Здоровье', 'Опытный', 'Зал', 'Дальше', 'Женщина', 'Дальше', 'Дальше', 'Дальше', 'Ничего, всё в порядке', 'Дальше', 'Дальше',
    'Рассказать подробнее — ещё пара вопросов', 'Дальше', 'Нет', 'На ногах', 'Ягодицы', 'Дальше', 'Выпады', 'Дальше', 'Вечером', 'Да, по фото', 'Без лактозы', 'Дальше',
    'Итоги недели', 'Дальше', 'Не знаю — посчитай сам'],
  // после анкеты — составление программы: частота и длительность, потом дни (одной строкой и по «Изменить»)
  ['/?mock=guest', 'Занимаюсь сам', 'Начать', 'Сила', 'Новичок', 'Зал', 'Дальше', 'Мужчина', 'Дальше', 'Дальше', 'Дальше', 'Ничего, всё в порядке', 'Дальше', 'Дальше', 'Составить программу'],
  // частота и длительность — одной строкой; 12 вариантов — по «Изменить частоту и время»
  ['/?mock=guest', 'Занимаюсь сам', 'Начать', 'Сила', 'Новичок', 'Зал', 'Дальше', 'Мужчина', 'Дальше', 'Дальше', 'Дальше', 'Ничего, всё в порядке', 'Дальше', 'Дальше', 'Составить программу', 'Изменить частоту и время'],
  ['/?mock=guest', 'Занимаюсь сам', 'Начать', 'Сила', 'Новичок', 'Зал', 'Дальше', 'Мужчина', 'Дальше', 'Дальше', 'Дальше', 'Ничего, всё в порядке', 'Дальше', 'Дальше', 'Составить программу', 'Дальше', 'Изменить дни и время'],
  // привычки при первом входе — в основной анкете (08.10.2026): обычные уже отмечены, + готовые шаблоны
  ['/?mock=guest', 'Занимаюсь сам', 'Начать', 'Здоровье', 'Опытный', 'Зал', 'Дальше', 'Женщина', 'Дальше', 'Дальше', 'Дальше', 'Ничего, всё в порядке', 'Дальше'],
  // похудение: вопрос о темпе с нормой калорий у каждого варианта
  ['/?mock=guest', 'Занимаюсь сам', 'Начать', 'Похудение', 'Новичок', 'Зал', 'Дальше', 'Женщина', 'Дальше', 'Дальше', 'Дальше', 'Ничего, всё в порядке', 'Дальше', 'Дальше',
    'Рассказать подробнее — ещё пара вопросов', 'Дальше', 'Нет', 'Сидячая', 'Всё тело равномерно', 'Дальше', 'Делаю всё', 'Дальше', 'Утром', 'Да, по фото'],
  // тренировка клиента по одному упражнению (раскладка по мотивам Symmetry)
  ['/?mock=self', 'Свободная тренировка'],
  // ИИ-тренер — в меню «+» (облик «Воздух», 19.10.2026): на главной его карточки больше нет
  ['!/?mock=self', 'Добавить: тренировка, еда, вес', 'Спросить ИИ-тренера'],
  ['!/?mock=self', 'Добавить: тренировка, еда, вес', 'Спросить ИИ-тренера', 'Какой вес ставить сегодня?'],
  // «Я» — с аватарки на «Сегодня»: вкладки больше нет
  ['/?mock=self', 'Профиль и настройки'],
  // итоги недели у занимающегося сам: карточка на главной (?weekcard — в любой день), панель и разбор ИИ
  ['/me?mock=self&weekcard=1', 'Смотреть'],
  ['/me?mock=self&weekcard=1', 'Смотреть', 'Разобрать неделю'],
  ['/me/profile?mock=self&billing=1'],
  // красная кнопка «добавить» раскрыта: столбик пунктов над доком (как в ONLYFITS);
  // «!» — без начатой тренировки, иначе на кнопке таймер, а не меню
  ['!/?mock=self', 'Добавить: тренировка, еда, вес'],
  // экскурсия по приложению (сама в автоматическом браузере не стартует — запускаем из «Я»)
  // настройки в «Я» свёрнуты одной строкой (облик «Воздух»): сначала раскрыть
  ['/me/profile', 'Настройки'],
  ['/profile', 'Настройки'],
  ['/me/profile', 'Настройки', 'Как пользоваться приложением'],
  ['/me/profile', 'Настройки', 'Как пользоваться приложением', 'Дальше', 'Дальше'],
  // счётчик калорий (режим «сам» уже запомнен): текстом → черновик с граммами, и вручную
  // остальные способы записать еду — в шторке «Другой способ»
  ['/me/nutrition', 'Другой способ'],
  ['/me/nutrition', 'Другой способ', 'Написать словами'],
  ['/me/nutrition', 'Другой способ', 'Вручную'],
  ['/me/nutrition', 'Прошлая неделя'],
  // «План» у занимающегося сам с программой (демо «Мел и гриф»): вся программа — по строке,
  // изменения — шторкой. В самом конце: ?mock=self&demo=chalk запоминается и сменил бы роль
  // и демо у всех экранов после него
  ['/me/program?mock=self&demo=chalk', 'Вся программа'],
  ['/me/program?mock=self&demo=chalk', 'Изменить программу'],
  // пропущенная тренировка программы: «Сделал / Пропустить / Перенести» и окно переноса
  // план из бота «БАЗА»: экран «тренировка готова», отметка согласия, первая неделя и «Дальше в плане»
  ['/?mock=guest&plan=demo'],
  ['/?mock=guest&plan=demo', 'Начать тренировку'],
  ['!/?mock=guest&plan=demo', 'Даю согласие', 'Начать тренировку'],
  ['!/?mock=guest&plan=demo', 'Даю согласие', 'Поставить план и начать позже'],
  ['!/?mock=guest&plan=demo&rest=1', 'Даю согласие', 'Поставить план и начать позже', 'План'],
  ['/me?mock=self&demo=chalk&missed=1'],
  ['/me?mock=self&demo=chalk&missed=1', 'Перенести'],
];

function detect(viewportWidth) {
  const bad = [];
  const seen = new Set();
  const insideScroller = (el) => {
    for (let n = el.parentElement; n; n = n.parentElement) {
      const o = getComputedStyle(n).overflowX;
      if (o === 'auto' || o === 'scroll') return true;
    }
    return false;
  };
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    // обрезка надписи — и в прокручиваемых рядах тоже: многоточие там прячет текст так же
    const ellipsis = cs.textOverflow === 'ellipsis' && el.scrollWidth - el.clientWidth > 1;
    const clamped = cs.webkitLineClamp && cs.webkitLineClamp !== 'none' && el.scrollHeight - el.clientHeight > 2;
    if ((ellipsis || clamped) && !el.closest('[data-clamp-ok]') && el.getBoundingClientRect().width > 0) {
      const key = `t${el.tagName}${Math.round(el.getBoundingClientRect().top)}`;
      if (!seen.has(key)) {
        seen.add(key);
        bad.push({ why: 'cut', tag: el.tagName, text: (el.textContent || '').trim().slice(0, 40) });
      }
    }
    if (insideScroller(el)) continue;
    // украшение (aria-hidden) внутри блока, который обрезает его намеренно (data-clip-ok):
    // вращающееся кольцо в углу большой карточки дня
    if (el.closest('[aria-hidden="true"]') && el.closest('[data-clip-ok]')) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;

    if (r.right > viewportWidth + 1) {
      const key = `v${el.tagName}${el.className}${Math.round(r.right)}`;
      if (!seen.has(key)) {
        seen.add(key);
        bad.push({ why: 'viewport', tag: el.tagName, right: Math.round(r.right), text: (el.textContent || '').trim().slice(0, 40) });
      }
    }
    if (el.scrollWidth - el.clientWidth > 2 && cs.overflowX !== 'auto' && cs.overflowX !== 'scroll' && !el.hasAttribute('data-clip-ok')) {
      const key = `c${el.tagName}${Math.round(r.top)}`;
      if (!seen.has(key)) {
        seen.add(key);
        bad.push({ why: 'clipped', tag: el.tagName, over: el.scrollWidth - el.clientWidth, text: (el.textContent || '').trim().slice(0, 40) });
      }
    }
  }
  return bad;
}

/** Панели открываются кликом по строке меню — ищем её по aria-label или началу подписи. */
function clickByLabel(label) {
  const byAria = document.querySelector(`[aria-label="${label}"]`);
  if (byAria) {
    byAria.click();
    return true;
  }
  const candidates = [...document.querySelectorAll('button, div[style], span')].filter(
    (e) => e.textContent.trim().startsWith(label) && e.textContent.trim().length < label.length + 60,
  );
  // последний шанс — начало aria-label: у кнопок вроде «Действия с упражнением
  // «Жим лёжа»» подпись включает название, заранее известное только частично
  const el = candidates.find((e) => e.tagName === 'BUTTON') ?? candidates[candidates.length - 1]
    ?? document.querySelector(`[aria-label^="${label}"]`);
  if (!el) return false;
  el.click();
  return true;
}

// CHECK_LAYOUT_ONLY=cl_anna — только экраны, где путь или кнопки содержат подстроку:
// быстрая проверка одной правки локально (полный прогон — в CI)
const ONLY = process.env.CHECK_LAYOUT_ONLY;
// CHECK_LAYOUT_SHOTS=папка — сохранить снимок каждого экрана (для глазного разбора облика)
const SHOTS = process.env.CHECK_LAYOUT_SHOTS;
let shotN = 0;
const RUN_SCREENS = ONLY ? SCREENS.filter((s) => s.filter(Boolean).join(' ').includes(ONLY)) : SCREENS;

const browser = await chromium.launch(CHROME ? { executablePath: CHROME } : {});
let total = 0;

/**
 * Кнопку ищем до ~3 с, а не один раз: на медленной машине CI экран иногда ещё
 * грузится через 0,85 с, и проверка падала «кнопка не найдена» на ровном месте.
 */
async function clickWhenReady(page, label) {
  for (let t = 0; t < 10; t++) {
    if (await page.evaluate(clickByLabel, label)) return true;
    await page.waitForTimeout(300);
  }
  return false;
}

for (const width of WIDTHS.length ? WIDTHS : [320, 360, 390, 420]) {
  let problems = 0;
  let failed = [];
  const openPage = async () => {
    const p = await (await browser.newContext({ viewport: { width, height: 844 } })).newPage();
    // CHECK_LAYOUT_CPU=4 — медленный процессор, как у машины CI (там проверка ведёт себя иначе)
    const cpu = Number(process.env.CHECK_LAYOUT_CPU ?? 0);
    if (cpu > 1) await (await p.context().newCDPSession(p)).send('Emulation.setCPUThrottlingRate', { rate: cpu });
    p.on('pageerror', (e) => {
      problems += 1;
      console.log(`  ОШИБКА JS: ${e.message.slice(0, 140)}`);
    });
    // неудачные запросы экрана — чтобы «кнопка не найдена» в CI было с чем разбирать
    p.on('requestfailed', (r) => failed.push(`${r.failure()?.errorText ?? 'failed'} ${r.url().replace(BASE, '')}`));
    p.on('response', (r) => { if (r.status() >= 400 && !r.url().includes('/api/')) failed.push(`${r.status()} ${r.url().replace(BASE, '')}`); });
    return p;
  };
  let page = await openPage();

  /** Один экран: открыть, пройти кнопки, проверить. Бросает, если упал сам браузер. */
  async function checkScreen(routeIn, labels) {
    failed = [];
    // «!» в начале — с чистой тренировкой: иначе экран продолжит начатую раньше
    // (одна тренировка за раз), а не начнёт нужную из шаблона
    let route = routeIn;
    if (route.startsWith('!')) {
      route = route.slice(1);
      await page.evaluate(() => { try { localStorage.removeItem('fit.workout.draft'); } catch { /* нет доступа — не страшно */ } }).catch(() => {});
    }
    await page.goto(BASE + route, { waitUntil: 'networkidle' }).catch(() => {});
    await page.waitForTimeout(850);
    let missing = null;
    for (const label of labels.filter(Boolean)) {
      const opened = await clickWhenReady(page, label);
      if (!opened) { missing = label; break; }
      await page.waitForTimeout(900);
    }
    // ненайденная кнопка — тоже проблема: иначе экран молча выпадает из проверки
    if (missing) {
      problems += 1;
      // что на экране вместо нужной кнопки — без этого причину в CI не понять
      const seen = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 160)).catch(() => '');
      console.log(`${route} → ${labels.join(' → ')}: кнопка «${missing}» не найдена · на экране: ${seen}`);
      if (failed.length) console.log(`   не загрузилось: ${failed.slice(0, 6).join(' | ')}`);
      return;
    }
    const label = labels.filter(Boolean).join(' → ');
    if (SHOTS) {
      shotN += 1;
      const name = `${width}-${String(shotN).padStart(3, '0')}-${(route + ' ' + label).replace(/[^\p{L}\p{N}]+/gu, '_').slice(0, 60)}.png`;
      await page.screenshot({ path: `${SHOTS}/${name}` }).catch(() => {});
    }
    const bad = await page.evaluate(detect, width);
    if (bad.length) {
      problems += bad.length;
      console.log(`\n${width}px · ${route}${label ? ' → ' + label : ''}`);
      for (const x of bad.slice(0, 6)) console.log('   ', JSON.stringify(x));
    }
  }

  for (const [route, ...labels] of RUN_SCREENS) {
    try {
      await checkScreen(route, labels);
    } catch (e) {
      // Упала вкладка headless-браузера в CI (нехватка памяти за полсотни переходов) —
      // это не вёрстка приложения: открываем вкладку заново и повторяем экран один раз
      if (!/crash|closed/i.test(String(e?.message ?? e))) throw e;
      console.log(`  (вкладка браузера упала на ${route} — открываю заново)`);
      await page.context().close().catch(() => {});
      page = await openPage();
      await checkScreen(route, labels);
    }
  }
  console.log(`${width}px: проблем ${problems}`);
  total += problems;
  await page.context().close().catch(() => {});
}

await browser.close();
console.log(total === 0 ? '\nВёрстка чистая на всех проверенных ширинах.' : `\nВсего проблем: ${total}`);
process.exit(total === 0 ? 0 : 1);
