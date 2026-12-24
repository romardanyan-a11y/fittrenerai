import type React from 'react';

/**
 * Единый набор штриховых иконок.
 *
 * До этого интерфейс держался на эмодзи: они разные на iOS/Android/Telegram-webview,
 * цветные вразнобой и не подчиняются теме — именно от них интерфейс выглядел
 * самодельным. Здесь один стиль: штрих 1.75, скруглённые концы, currentColor.
 */
export type IconName =
  | 'users' | 'calendar' | 'dumbbell' | 'user' | 'chart' | 'gift' | 'megaphone'
  | 'link' | 'card' | 'plus' | 'chevron' | 'camera' | 'note' | 'ruler' | 'apple'
  | 'doc' | 'play' | 'edit' | 'trash' | 'check' | 'flame' | 'snow' | 'trophy' | 'sparkles'
  | 'lock' | 'timer' | 'target' | 'blocks' | 'search' | 'video' | 'sun' | 'moon' | 'back'
  | 'sleep' | 'muscle' | 'bolt' | 'ticket' | 'scale' | 'star'
  | 'send' | 'refresh' | 'close' | 'mic' | 'warning' | 'money' | 'pin'
  | 'book' | 'chain' | 'news' | 'up' | 'down' | 'copy' | 'minus' | 'bell'
  | 'more' | 'expand' | 'home' | 'chat'
  // привычки дня без эмодзи (облик «Мел и гриф», октябрь 2026)
  | 'drop' | 'steps' | 'protein' | 'nope' | 'pill' | 'cup'
  // док «Мел и гриф»: еда — вилка с ножом, прогресс — столбики, сегодня — стопка блинов (как на макете)
  | 'utensils' | 'bars' | 'stack'
  // настройки «Я» — три ползунка (облик «Воздух», 19.10.2026)
  | 'settings';

const PATHS: Record<IconName, React.ReactNode> = {
  utensils: <><path d="M7 3.5v6.2a2.3 2.3 0 0 0 2.3 2.3h0A2.3 2.3 0 0 0 11.6 9.7V3.5M9.3 3.5V21" /><path d="M17.4 21V3.6c-2.1.6-3.4 2.8-3.4 6.2v3.4h3.4" /></>,
  // «Прогресс» на доке, как на макете: три тяжёлых столбика по возрастанию, без оси
  bars: <><rect x="3.6" y="13.6" width="4.2" height="7.4" rx="2.1" fill="currentColor" stroke="none" /><rect x="9.9" y="8.6" width="4.2" height="12.4" rx="2.1" fill="currentColor" stroke="none" /><rect x="16.2" y="3" width="4.2" height="18" rx="2.1" fill="currentColor" stroke="none" /></>,
  // «Сегодня» клиента, как на макете: стопка блинов сбоку — пять полос, середина шире
  stack: <><rect x="8.3" y="3.4" width="7.4" height="2.7" rx="1.35" fill="currentColor" stroke="none" /><rect x="5" y="7.1" width="14" height="2.7" rx="1.35" fill="currentColor" stroke="none" /><rect x="3.4" y="10.8" width="17.2" height="2.7" rx="1.35" fill="currentColor" stroke="none" /><rect x="5" y="14.5" width="14" height="2.7" rx="1.35" fill="currentColor" stroke="none" /><rect x="8.3" y="18.2" width="7.4" height="2.7" rx="1.35" fill="currentColor" stroke="none" /></>,
  drop: <><path d="M12 3.5c3.2 4 5.8 7.2 5.8 10.4a5.8 5.8 0 0 1-11.6 0C6.2 10.7 8.8 7.5 12 3.5z" /><path d="M9.4 14.4a2.7 2.7 0 0 0 2.4 2.5" /></>,
  steps: <><path d="M7.4 3.8c1.7 0 2.7 1.9 2.7 4.3 0 2-.8 3.4-2.4 3.4S5 10.6 5 8.4c0-2.4.8-4.6 2.4-4.6z" /><path d="M5.6 14.2h4.1v1.6a2 2 0 0 1-4.1 0z" /><path d="M16.6 8.3c1.6 0 2.4 2.2 2.4 4.6 0 2.2-1 3.1-2.6 3.1s-2.4-1.4-2.4-3.4c0-2.4 1-4.3 2.6-4.3z" /><path d="M14.3 18.7h4.1v1.5a2 2 0 0 1-4.1 0z" /></>,
  protein: <><path d="M12 3.6c3.6 0 6.3 4.6 6.3 8.9a6.3 6.3 0 0 1-12.6 0C5.7 8.2 8.4 3.6 12 3.6z" /><circle cx="12" cy="13.4" r="2.6" /></>,
  nope: <><circle cx="12" cy="12" r="8.3" /><path d="M6.2 6.2l11.6 11.6" /></>,
  pill: <><rect x="3.6" y="8.6" width="16.8" height="6.8" rx="3.4" transform="rotate(-35 12 12)" /><path d="M10.1 9.2l3.9 5.6" /></>,
  cup: <><path d="M5 8.5h11v5.5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5z" /><path d="M16 10h1.6a2.4 2.4 0 0 1 0 4.8H16" /><path d="M8.5 3.6c-.6.9.6 1.6 0 2.6M12 3.6c-.6.9.6 1.6 0 2.6" /></>,
  users: <><circle cx="9" cy="8" r="3.2" /><path d="M3.5 19.5c0-3 2.5-5 5.5-5s5.5 2 5.5 5" /><path d="M16 5.6a3.2 3.2 0 0 1 0 6.2" /><path d="M17.5 14.8c2 .6 3.5 2.4 3.5 4.7" /></>,
  calendar: <><rect x="3.2" y="5" width="17.6" height="16" rx="3.2" /><path d="M3.2 10h17.6M8 3v4M16 3v4" /><circle cx="8.5" cy="14.5" r="1.1" fill="currentColor" stroke="none" /></>,
  dumbbell: <><path d="M4 9v6M7 7.5v9M17 7.5v9M20 9v6M7 12h10" /></>,
  user: <><circle cx="12" cy="8" r="3.6" /><path d="M4.5 20c0-3.6 3.2-6 7.5-6s7.5 2.4 7.5 6" /></>,
  chart: <><path d="M4 19V5M4 19h16" /><path d="M8 15.5l3.5-4 3 2.5L20 8" /></>,
  gift: <><rect x="3.5" y="9.5" width="17" height="11.5" rx="2.6" /><path d="M3.5 13.5h17M12 9.5V21" /><path d="M12 9.5S10.5 3.4 8 3.4 6.2 9.5 12 9.5zM12 9.5s1.5-6.1 4-6.1 1.8 6.1-4 6.1z" /></>,
  megaphone: <><path d="M4 10.5v3a2 2 0 0 0 2 2h1.5L15 20V4L7.5 8.5H6a2 2 0 0 0-2 2z" /><path d="M18.5 9.2a4 4 0 0 1 0 5.6" /></>,
  link: <><path d="M10.5 13.5a4 4 0 0 0 5.7 0l2.6-2.6a4 4 0 1 0-5.7-5.7l-1.3 1.3" /><path d="M13.5 10.5a4 4 0 0 0-5.7 0l-2.6 2.6a4 4 0 1 0 5.7 5.7l1.3-1.3" /></>,
  card: <><rect x="3" y="5.5" width="18" height="13" rx="3" /><path d="M3 10h18" /></>,
  plus: <><path d="M12 5.5v13M5.5 12h13" /></>,
  chevron: <><path d="M9.5 5.5l6.5 6.5-6.5 6.5" /></>,
  back: <><path d="M14.5 5.5L8 12l6.5 6.5" /></>,
  camera: <><rect x="3" y="7" width="18" height="13" rx="3.2" /><circle cx="12" cy="13.5" r="3.6" /><path d="M8.5 7l1.4-2.6h4.2L15.5 7" /></>,
  note: <><path d="M5 4.5h9.5L19 9v10.5a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 4 19.5v-13A1.5 1.5 0 0 1 5.5 5z" /><path d="M14 4.5V9h4.5M8 13h8M8 16.5h5" /></>,
  ruler: <><rect x="2.6" y="8.4" width="18.8" height="7.2" rx="2" transform="rotate(-8 12 12)" /><path d="M7 9.6v2.4M11 8.9v3.2M15 8.3v2.4M19 7.6v3.2" /></>,
  apple: <><path d="M12 8.5c-1.2-1.6-3.4-2-5-.8-1.8 1.4-2 4.4-.6 7 1 1.9 2.6 3.8 4.2 3.8.9 0 1.3-.5 2.4-.5s1.4.5 2.4.5c1.6 0 3.2-1.9 4.2-3.8 1.4-2.6 1.2-5.6-.6-7-1.6-1.2-3.8-.8-5 .8z" /><path d="M12 8.5c.2-1.6 1.3-3 2.9-3.4" /></>,
  doc: <><path d="M6 3.5h7.5L19 9v11a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20V5a1.5 1.5 0 0 1 1.5-1.5z" /><path d="M13 3.5V9h5.5M8.5 13h7M8.5 17h4.5" /></>,
  play: <><path d="M8 5.6l10 6.4-10 6.4z" /></>,
  edit: <><path d="M4.5 19.5l4.2-.9L19.3 8.3a2 2 0 0 0 0-2.8l-.8-.8a2 2 0 0 0-2.8 0L5.1 15.3z" /><path d="M14.8 6.9l2.3 2.3" /></>,
  trash: <><path d="M4.5 7h15M9.5 7V5.2A1.2 1.2 0 0 1 10.7 4h2.6a1.2 1.2 0 0 1 1.2 1.2V7" /><path d="M6.5 7l.9 12.1a1.5 1.5 0 0 0 1.5 1.4h6.2a1.5 1.5 0 0 0 1.5-1.4L17.5 7" /></>,
  check: <><path d="M5 12.5l4.5 4.5L19 7" /></>,
  // заморозка серии (как у Duolingo): снежинка — пропущенный день сохранён
  snow: <><path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9" /><path d="M9.6 4.6 12 7l2.4-2.4M9.6 19.4 12 17l2.4 2.4" /></>,
  flame: <path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" />,
  trophy: <><path d="M7.5 4.5h9v5a4.5 4.5 0 0 1-9 0z" /><path d="M7.5 6H5a2.5 2.5 0 0 0 2.5 4.5M16.5 6H19a2.5 2.5 0 0 1-2.5 4.5" /><path d="M12 14v3.5M8.5 20h7" /></>,
  sparkles: <><path d="M12 3.5l1.6 4.4 4.4 1.6-4.4 1.6L12 15.5l-1.6-4.4L6 9.5l4.4-1.6z" /><path d="M18 15l.8 2.2L21 18l-2.2.8L18 21l-.8-2.2L15 18l2.2-.8z" /></>,
  timer: <><circle cx="12" cy="13.5" r="7.5" /><path d="M12 9.5v4l2.5 1.8M9.5 2.5h5" /></>,
  target: <><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="4" /><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" /></>,
  lock: <><rect x="5" y="10.5" width="14" height="9.5" rx="2.5" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" /></>,
  blocks: <><rect x="3.5" y="3.5" width="7" height="7" rx="2" /><rect x="13.5" y="3.5" width="7" height="7" rx="2" /><rect x="3.5" y="13.5" width="7" height="7" rx="2" /><path d="M17 13.5v7M13.5 17h7" /></>,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="M15.8 15.8L20.5 20.5" /></>,
  video: <><rect x="3" y="6" width="12.5" height="12" rx="3" /><path d="M15.5 10.5l5.5-3v9l-5.5-3z" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7" /></>,
  moon: <><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" /></>,
  // Сон и мышцы рисуем крупными формами: эти иконки стоят в подписях 12-14px,
  // и любая мелкая деталь там превращается в кашу.
  sleep: <><path d="M19.5 14.8A8 8 0 0 1 9.2 4.5a8 8 0 1 0 10.3 10.3z" /></>,
  // Согнутая рука. На 13-14px читается условно, поэтому стоит только рядом со
  // словом «Мышцы» — там, где смысл несёт подпись, а иконка держит ритм строки.
  // согнутая рука: плечо слева, предплечье вверх, кулак сверху, бицепс горкой
  muscle: <><path d="M3.5 19.5h10.2a5.3 5.3 0 0 0 5.3-5.3V7.5A3 3 0 0 0 16 4.5h-1.4A1.6 1.6 0 0 0 13 6.1v1.3a1.6 1.6 0 0 0 1.6 1.6h.4v3.6c-3-2.5-7.8-2.3-11.5.5z" /><path d="M8.5 15.6c1.9.9 4 .8 5.6-.4" /></>,
  home: <><path d="M4 10.2 12 4l8 6.2V19a1.5 1.5 0 0 1-1.5 1.5H15v-5.2a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v5.2H5.5A1.5 1.5 0 0 1 4 19z" /></>,
  bolt: <><path d="M13.2 3.5L6 13.2h4.7l-.9 7.3L17 10.8h-4.7z" /></>,
  // абонемент: билет с насечкой
  ticket: <><path d="M3.5 8.2a1.7 1.7 0 0 1 1.7-1.7h13.6a1.7 1.7 0 0 1 1.7 1.7v2a2.2 2.2 0 0 0 0 3.6v2a1.7 1.7 0 0 1-1.7 1.7H5.2a1.7 1.7 0 0 1-1.7-1.7v-2a2.2 2.2 0 0 0 0-3.6z" /><path d="M14 7.5v2M14 14.5v2" /></>,
  // вес тела: рычажные весы
  scale: <><path d="M12 4.6v15M8 19.6h8M4 8h16" /><path d="M4 8l-2.6 5.4a3 3 0 0 0 5.2 0z" /><path d="M20 8l-2.6 5.4a3 3 0 0 0 5.2 0z" /><circle cx="12" cy="4.6" r="1.4" /></>,
  // избранное: заливка включается через style={{ fill: 'currentColor' }}
  star: <><path d="M12 3.8l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 10l5.9-.9z" /></>,
  // переписка с тренером: облачко с хвостиком и две строки текста
  chat: <><path d="M5.5 4.5h13a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2H10l-4.5 3.5V17H5.5a2 2 0 0 1-2-2V6.5a2 2 0 0 1 2-2z" /><path d="M8 9.5h8M8 12.8h5" /></>,
  send: <><path d="M20.5 3.5L10.8 13.2" /><path d="M20.5 3.5l-6.2 17-3.5-7.3-7.3-3.5z" /></>,
  refresh: <><path d="M20 12a8 8 0 1 1-2.6-5.9" /><path d="M20.5 3.5v4.2h-4.2" /></>,
  close: <><path d="M6 6l12 12M18 6L6 18" /></>,
  mic: <><rect x="9" y="2.8" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3.2M8.5 21.2h7" /></>,
  warning: <><path d="M12 4.2l8.5 15H3.5z" /><path d="M12 10v4M12 16.8v.2" /></>,
  money: <><rect x="2.8" y="6" width="18.4" height="12" rx="3" /><circle cx="12" cy="12" r="2.8" /><path d="M6.2 9.5v5M17.8 9.5v5" /></>,
  pin: <><path d="M12 21s6.5-6.2 6.5-11a6.5 6.5 0 1 0-13 0C5.5 14.8 12 21 12 21z" /><circle cx="12" cy="10" r="2.4" /></>,
  book: <><path d="M4 5.2A1.7 1.7 0 0 1 5.7 3.5H19v14.8H5.7A1.7 1.7 0 0 0 4 20z" /><path d="M4 5.2v14.8" /><path d="M8 8h7M8 11.5h5" /></>,
  chain: <><path d="M9.5 14.5l5-5" /><path d="M11.5 6.5l1.6-1.6a3.6 3.6 0 0 1 5.1 5.1l-1.6 1.6" /><path d="M12.5 17.5l-1.6 1.6a3.6 3.6 0 0 1-5.1-5.1l1.6-1.6" /></>,
  copy: <><rect x="8.5" y="8.5" width="12" height="12" rx="2.6" /><path d="M15.5 5.5v-.6a1.4 1.4 0 0 0-1.4-1.4H4.9a1.4 1.4 0 0 0-1.4 1.4v9.2a1.4 1.4 0 0 0 1.4 1.4h.6" /></>,
  news: <><rect x="3" y="5.5" width="14.5" height="13" rx="2.2" /><path d="M17.5 9h2A1.5 1.5 0 0 1 21 10.5v6a2 2 0 0 1-2 2" /><path d="M6 9h8M6 12.5h8M6 16h5" /></>,
  up: <><path d="M12 19V6M6 11.5L12 5.5l6 6" /></>,
  down: <><path d="M12 5v13M6 12.5l6 6 6-6" /></>,
  minus: <><path d="M5.5 12h13" /></>,
  bell: <><path d="M6 9a6 6 0 0 1 12 0c0 4 1.4 5.4 2 6H4c.6-.6 2-2 2-6Z" /><path d="M10 19.5a2 2 0 0 0 4 0" /></>,
  more: <><circle cx="5.5" cy="12" r="1.35" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.35" fill="currentColor" stroke="none" /><circle cx="18.5" cy="12" r="1.35" fill="currentColor" stroke="none" /></>,
  settings: <><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>,
  expand: <><path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15" /></>,
};

export function Icon({
  name,
  size = 20,
  color,
  strokeWidth = 1.75,
  style,
}: {
  name: IconName;
  size?: number;
  color?: string;
  strokeWidth?: number;
  style?: React.CSSProperties;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color ?? 'currentColor'}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flexShrink: 0, display: 'block', ...style }}
      aria-hidden
    >
      {PATHS[name]}
    </svg>
  );
}

/**
 * Иконка достижения по ключу. Живёт рядом с набором иконок, а не в экране:
 * достижения показывают и домашний экран клиента, и отчёт о прогрессе, который
 * тренер отправляет клиенту, — расходиться им нельзя. Эмодзи-бейджи выглядели
 * заглушками и рисуются по-разному на разных телефонах.
 */
export const ACHIEVEMENT_ICON: Record<string, IconName> = {
  first: 'target', w5: 'flame', w10: 'dumbbell', w25: 'sparkles', w50: 'star', w100: 'trophy', w200: 'trophy',
  t1: 'blocks', t10: 'blocks', t50: 'stack', t100: 'chart', t250: 'chart',
  streak2: 'bolt', streak4: 'bolt', streak8: 'flame', streak12: 'calendar', streak26: 'star',
  pr: 'up', pr5: 'chart', pr15: 'trophy',
  s100: 'check', s500: 'check', s1000: 'star',
  week4: 'flame', early: 'sun', late: 'moon', weekend: 'calendar', comeback: 'refresh',
};
