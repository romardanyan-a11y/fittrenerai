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
  | 'doc' | 'play' | 'edit' | 'trash' | 'check' | 'flame' | 'trophy' | 'sparkles'
  | 'timer' | 'target' | 'blocks' | 'search' | 'video' | 'sun' | 'moon' | 'back'
  | 'sleep' | 'muscle' | 'bolt' | 'ticket' | 'scale' | 'torso' | 'leg' | 'bell' | 'meal' | 'star'
  | 'send' | 'refresh' | 'close' | 'settings' | 'mic' | 'medal' | 'warning' | 'money' | 'pin'
  | 'book' | 'chain' | 'news' | 'siren' | 'pen' | 'up' | 'down';

const PATHS: Record<IconName, React.ReactNode> = {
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
  flame: <><path d="M12 3.5s5 3.7 5 8.2a5 5 0 0 1-10 0c0-1.6.7-3 1.6-4.1.3 1.2 1 2 1.9 2.2C10.8 8 11.5 5.6 12 3.5z" /><path d="M12 20.5a3 3 0 0 0 3-3c0-1.8-3-3.8-3-3.8s-3 2-3 3.8a3 3 0 0 0 3 3z" /></>,
  trophy: <><path d="M7.5 4.5h9v5a4.5 4.5 0 0 1-9 0z" /><path d="M7.5 6H5a2.5 2.5 0 0 0 2.5 4.5M16.5 6H19a2.5 2.5 0 0 1-2.5 4.5" /><path d="M12 14v3.5M8.5 20h7" /></>,
  sparkles: <><path d="M12 3.5l1.6 4.4 4.4 1.6-4.4 1.6L12 15.5l-1.6-4.4L6 9.5l4.4-1.6z" /><path d="M18 15l.8 2.2L21 18l-2.2.8L18 21l-.8-2.2L15 18l2.2-.8z" /></>,
  timer: <><circle cx="12" cy="13.5" r="7.5" /><path d="M12 9.5v4l2.5 1.8M9.5 2.5h5" /></>,
  target: <><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="4" /><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" /></>,
  blocks: <><rect x="3.5" y="3.5" width="7" height="7" rx="2" /><rect x="13.5" y="3.5" width="7" height="7" rx="2" /><rect x="3.5" y="13.5" width="7" height="7" rx="2" /><path d="M17 13.5v7M13.5 17h7" /></>,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="M15.8 15.8L20.5 20.5" /></>,
  video: <><rect x="3" y="6" width="12.5" height="12" rx="3" /><path d="M15.5 10.5l5.5-3v9l-5.5-3z" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7" /></>,
  moon: <><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" /></>,
  // Сон и мышцы рисуем крупными формами: эти иконки стоят в подписях 12-14px,
  // и любая мелкая деталь там превращается в кашу.
  sleep: <><path d="M19.5 14.8A8 8 0 0 1 9.2 4.5a8 8 0 1 0 10.3 10.3z" /></>,
  muscle: <><path d="M4.5 18v-3.4a3.4 3.4 0 0 1 3.4-3.4h2.3l1.3-3.1a3 3 0 0 1 5.7.9 8 8 0 0 1-2.6 7.3l-1.5 1.3a3.4 3.4 0 0 1-2.2.9H7.9A3.4 3.4 0 0 1 4.5 18z" /></>,
  bolt: <><path d="M13.2 3.5L6 13.2h4.7l-.9 7.3L17 10.8h-4.7z" /></>,
  // абонемент: билет с насечкой
  ticket: <><path d="M3.5 8.2a1.7 1.7 0 0 1 1.7-1.7h13.6a1.7 1.7 0 0 1 1.7 1.7v2a2.2 2.2 0 0 0 0 3.6v2a1.7 1.7 0 0 1-1.7 1.7H5.2a1.7 1.7 0 0 1-1.7-1.7v-2a2.2 2.2 0 0 0 0-3.6z" /><path d="M14 7.5v2M14 14.5v2" /></>,
  // вес тела: напольные весы
  scale: <><rect x="3.5" y="4.5" width="17" height="15" rx="3.2" /><path d="M8.5 9.5a5 5 0 0 1 7 0" /><path d="M12 12.5l2.2-2" /></>,
  // корпус/грудь: контур торса
  torso: <><path d="M7.5 4.5h9l-.7 4.2a3 3 0 0 0 .5 2.2l.9 1.3a3 3 0 0 1 .5 1.7v5.6H6.3v-5.6a3 3 0 0 1 .5-1.7l.9-1.3a3 3 0 0 0 .5-2.2z" /><path d="M12 4.5v15" /></>,
  leg: <><path d="M9 3.5h5.2l-.4 5.6a6 6 0 0 0 .5 2.9l1.1 2.5a4 4 0 0 1 .3 1.6v4.4" /><path d="M9 3.5l.5 6.2a7 7 0 0 1-.6 3.4L8 15.4a5 5 0 0 0-.4 2v3.1" /></>,
  bell: <><path d="M6.5 10.2a5.5 5.5 0 0 1 11 0v3.4l1.4 2.6H5.1l1.4-2.6z" /><path d="M10 19a2.2 2.2 0 0 0 4 0" /></>,
  meal: <><circle cx="12" cy="12" r="8.2" /><circle cx="12" cy="12" r="4" /></>,
  // избранное: заливка включается через style={{ fill: 'currentColor' }}
  star: <><path d="M12 3.8l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 10l5.9-.9z" /></>,
  send: <><path d="M20.5 3.5L10.8 13.2" /><path d="M20.5 3.5l-6.2 17-3.5-7.3-7.3-3.5z" /></>,
  refresh: <><path d="M20 12a8 8 0 1 1-2.6-5.9" /><path d="M20.5 3.5v4.2h-4.2" /></>,
  close: <><path d="M6 6l12 12M18 6L6 18" /></>,
  settings: <><circle cx="12" cy="12" r="3.2" /><path d="M12 2.8v2.6M12 18.6v2.6M4.5 7.8l2.2 1.3M17.3 14.9l2.2 1.3M4.5 16.2l2.2-1.3M17.3 9.1l2.2-1.3" /></>,
  mic: <><rect x="9" y="2.8" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3.2M8.5 21.2h7" /></>,
  medal: <><circle cx="12" cy="14.5" r="5.2" /><path d="M9.2 9.6L6.5 3.2h11l-2.7 6.4" /><path d="M12 12.4l.8 1.7 1.8.3-1.3 1.3.3 1.8-1.6-.9-1.6.9.3-1.8-1.3-1.3 1.8-.3z" /></>,
  warning: <><path d="M12 4.2l8.5 15H3.5z" /><path d="M12 10v4M12 16.8v.2" /></>,
  money: <><rect x="2.8" y="6" width="18.4" height="12" rx="3" /><circle cx="12" cy="12" r="2.8" /><path d="M6.2 9.5v5M17.8 9.5v5" /></>,
  pin: <><path d="M12 21s6.5-6.2 6.5-11a6.5 6.5 0 1 0-13 0C5.5 14.8 12 21 12 21z" /><circle cx="12" cy="10" r="2.4" /></>,
  book: <><path d="M4 5.2A1.7 1.7 0 0 1 5.7 3.5H19v14.8H5.7A1.7 1.7 0 0 0 4 20z" /><path d="M4 5.2v14.8" /><path d="M8 8h7M8 11.5h5" /></>,
  chain: <><path d="M9.5 14.5l5-5" /><path d="M11.5 6.5l1.6-1.6a3.6 3.6 0 0 1 5.1 5.1l-1.6 1.6" /><path d="M12.5 17.5l-1.6 1.6a3.6 3.6 0 0 1-5.1-5.1l1.6-1.6" /></>,
  news: <><rect x="3" y="5.5" width="14.5" height="13" rx="2.2" /><path d="M17.5 9h2A1.5 1.5 0 0 1 21 10.5v6a2 2 0 0 1-2 2" /><path d="M6 9h8M6 12.5h8M6 16h5" /></>,
  siren: <><path d="M6.5 19.5v-6a5.5 5.5 0 0 1 11 0v6z" /><path d="M4.5 19.5h15" /><path d="M12 3.5v2M5.6 6.1l1.4 1.4M18.4 6.1L17 7.5" /></>,
  pen: <><path d="M4.5 19.5l4.2-.9L19.3 8.3a2 2 0 0 0 0-2.8l-.8-.8a2 2 0 0 0-2.8 0L5.1 15.3z" /></>,
  up: <><path d="M12 19V6M6 11.5L12 5.5l6 6" /></>,
  down: <><path d="M12 5v13M6 12.5l6 6 6-6" /></>,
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
