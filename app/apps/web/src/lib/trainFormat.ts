import type { TrainFormat } from '@fit/shared';
import type { IconName } from '../components/Icon.js';

/** Формат занятий клиента — подписи и значки (отмечает тренер в карточке клиента). */
export const TRAIN_FORMAT_INFO: Record<TrainFormat, { label: string; icon: IconName; hint: string }> = {
  offline: { label: 'Офлайн', icon: 'dumbbell', hint: 'тренируетесь вместе в зале — тренировку ведёте вы' },
  online: { label: 'Онлайн', icon: 'video', hint: 'занимается сам по программе, вы на связи и видите результат' },
  hybrid: { label: 'Гибрид', icon: 'refresh', hint: 'часть тренировок с вами, часть — сам по программе' },
};

export const TRAIN_FORMAT_ORDER: TrainFormat[] = ['offline', 'online', 'hybrid'];
