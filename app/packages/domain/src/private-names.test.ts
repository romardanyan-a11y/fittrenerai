import { beforeAll, describe, expect, it } from 'vitest';

// Файл живёт в приложении и браузера не тянет, а тесты есть только у домена. Путь в переменной:
// иначе tsc пакета потребовал бы этот файл внутри rootDir.
const MODULE = '../../../apps/web/src/lib/privateNames.js';

let scrubPeople: (text: string) => string;
let rememberPeople: (data: unknown) => void;
let rememberPerson: (name: string | null | undefined) => void;

beforeAll(async () => {
  ({ scrubPeople, rememberPeople, rememberPerson } = await import(/* @vite-ignore */ MODULE));
  rememberPeople({ clients: [{ fullName: 'Анна Петрова' }, { fullName: 'Вера' }, { fullName: 'Соня' }, { fullName: 'Марк' }] });
  rememberPerson('Илья Тренер');
  rememberPerson(null);
});

describe('scrubPeople', () => {
  it('строчное имя не уходит в статистику', () => {
    expect(scrubPeople('анна')).toBe('имя');
    expect(scrubPeople('написать анне')).toBe('написать имя');
    expect(scrubPeople('вера')).toBe('имя');
  });

  it('имя с заглавной и в падежах тоже', () => {
    expect(scrubPeople('Анна')).toBe('имя');
    expect(scrubPeople('Записать Анну')).toBe('Записать имя');
    expect(scrubPeople('Петровой')).toBe('имя');
    expect(scrubPeople('Написать Марку')).toBe('Написать имя');
  });

  it('имя тренера из getMyCoach запоминается, а слово «Тренер» нет', () => {
    expect(scrubPeople('Написать Илье')).toBe('Написать имя');
    expect(scrubPeople('Тренер')).toBe('Тренер');
  });

  it('обычные подписи кнопок остаются', () => {
    for (const label of ['Завершить', 'Верх тела', 'верх тела', 'март', 'Сон', 'сон', 'Начать', 'Настройки', 'Рецепты', 'Вес сегодня', 'анкета']) {
      expect(scrubPeople(label)).toBe(label);
    }
  });

  it('названия упражнений и приёмов из ответов сервера именами не считаются', () => {
    rememberPeople({ exercises: [{ name: 'Жим лёжа' }], gymName: 'Основной зал' });
    expect(scrubPeople('Жим лёжа')).toBe('Жим лёжа');
  });

  it('подпись вида «Имя Фамилия», которую ещё не видели, вырезается', () => {
    expect(scrubPeople('Ольга Сидорова')).toBe('имя');
  });
});
