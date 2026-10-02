import { useState, type CSSProperties } from 'react';
import steel from '../assets/glyphs/steel/metrics.json';

/**
 * Число клеймом на стали — из картинок знаков, а не шрифтом. Лист знаков нарисован по
 * утверждённому макету (ChatGPT владельца, 02.10.2026) и нарезан по одному знаку:
 * .impeccable/build/glyphs. Заливка шрифта с шумом читалась плоской краской — разбор
 * Impeccable потребовал настоящую сталь с фаской и тёмным ободком, как на макете.
 *
 * Высота цифры — переменная --steel-h у родителя. Знаки стоят на общей базовой линии,
 * хвост запятой и «р» уходят ниже неё (место под ними оставляет родитель). Знака нет
 * в наборе или картинка не загрузилась — то же число обычным текстом.
 */

const URLS = import.meta.glob<string>('../assets/glyphs/steel/*.webp', { eager: true, query: '?url', import: 'default' });

type Glyph = { file: string; w: number; h: number; below: number };
const GLYPHS: Record<string, Glyph> = steel.glyphs;

/** на макете запятая мельче, чем на листе знаков */
const SCALE: Record<string, number> = { ',': 0.68 };
/** единица («кг», «раз», «с») — строчными, на 0,72 от высоты цифр, как на макете */
const UNIT = 0.72;
/** цифры на листе на десятую уже, чем на макете («42,5» там 214 px при высоте 72,5) */
const SX = 1.1;

const urlOf = (c: string) => {
  const g = GLYPHS[c];
  return g ? URLS[`../assets/glyphs/steel/${g.file}.webp`] : undefined;
};

export function SteelNumber({ value, unit, label, className }: {
  value: string;
  unit?: string;
  /** что прочитает экранный диктор: «Первый подход: 42,5 килограмма» */
  label: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const chars = [...value];
  const unitChars = unit ? [...unit] : [];
  const drawn = !failed && [...chars, ...unitChars].every((c) => urlOf(c));

  if (!drawn) {
    return (
      <div className={`steel-text ${className ?? ''}`} role="img" aria-label={label}>
        {value}
        {unit && <span className="steel-text-unit">{unit}</span>}
      </div>
    );
  }

  const glyph = (c: string, i: number, s: number) => {
    const g = GLYPHS[c]!;
    const k = s * (SCALE[c] ?? 1);
    const sx = s === 1 ? SX : 1;
    return (
      <img
        key={i}
        src={urlOf(c)}
        alt=""
        draggable={false}
        onError={() => setFailed(true)}
        style={{ '--gw': g.w * k * sx, '--gh': g.h * k, '--gb': g.below * k } as CSSProperties}
      />
    );
  };

  return (
    <div className={`steel ${className ?? ''}`} role="img" aria-label={label}>
      <span className="steel-run">{chars.map((c, i) => glyph(c, i, 1))}</span>
      {unit && <span className="steel-run">{unitChars.map((c, i) => glyph(c, i, UNIT))}</span>}
    </div>
  );
}
