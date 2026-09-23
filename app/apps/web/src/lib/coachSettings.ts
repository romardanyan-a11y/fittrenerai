import type { QueryClient } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { useApp } from '../store/app.js';
import { errorText } from './errors.js';

/**
 * Реквизиты для счетов спрашиваются в двух местах — во вкладке «Я» и прямо в
 * панели пакета, в момент первого счёта (иначе тренер упирался бы в «укажите
 * реквизиты» и шёл их искать). Один диалог на оба места.
 */
export async function askPaymentDetails(qc: QueryClient, current: string | null): Promise<boolean> {
  const { prompt, toast } = useApp.getState();
  const value = await prompt({
    title: 'Реквизиты для оплаты',
    message: 'Клиент увидит их в счёте. Например: «СБП +7 900 123-45-67, Сбербанк, Илья Т.» или ссылка на оплату.',
    defaultValue: current ?? '',
    placeholder: 'СБП +7 900 123-45-67, Сбербанк',
    confirmLabel: 'Сохранить',
    multiline: true,
    maxLength: 500,
  });
  if (value == null) return false;
  try {
    const next = await api.updateCoachSettings({ paymentDetails: value });
    qc.setQueryData(['coach-settings'], next);
    toast(next.paymentDetails ? 'Реквизиты сохранены ✓' : 'Реквизиты убраны');
    return !!next.paymentDetails;
  } catch (e) {
    toast(errorText(e, 'Не удалось сохранить'));
    return false;
  }
}
