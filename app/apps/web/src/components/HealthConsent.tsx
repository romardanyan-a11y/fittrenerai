import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { useApp, useIsSelf } from '../store/app.js';
import { haptics } from '../platform/telegram.js';
import { errorText } from '../lib/errors.js';
import { Button } from './ui.js';
import { Icon } from './Icon.js';
import { LegalLink } from './LegalLink.js';

/**
 * Согласие на обработку сведений о здоровье (152-ФЗ, ст. 10: вес, замеры, травмы, самочувствие —
 * особая категория, только с согласия). Новому человеку — отметкой на первом экране анкеты,
 * тому, кто пользовался до 07.10.2026, — один раз окном поверх приложения. Полный текст —
 * в политике, раздел «Согласие на обработку сведений о здоровье».
 */
export function useHealthConsent() {
  return useQuery({ queryKey: ['consent'], queryFn: () => api.getConsent(), staleTime: Infinity, retry: 1 });
}

const what = (self: boolean) =>
  `вес, замеры, травмы и ограничения, самочувствие — чтобы приложение считало нагрузку и питание${self ? '' : ', а тренер видел их'}`;

/** Отметка тушью (Ink Mark Rule): пусто — контур, отмечено — заливка цветом текста с галочкой цветом фона. */
export function ConsentCheck({ checked, onChange, forSelf }: { checked: boolean; onChange: (v: boolean) => void; /** человек ещё не вошёл в своё пространство, но тренера у него точно не будет */ forSelf?: boolean }) {
  const isSelf = useIsSelf();
  const self = forSelf ?? isSelf;
  return (
    <div className="consent-check">
      <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        aria-label={`Даю согласие на обработку моих сведений о здоровье: ${what(self)}`}
        className={checked ? 'consent-box on' : 'consent-box'}
        onClick={() => { haptics.selection(); onChange(!checked); }}
      >
        <span className="consent-mark" aria-hidden>{checked && <Icon name="check" size={15} strokeWidth={3} />}</span>
        <span>Даю согласие на обработку моих сведений о здоровье: {what(self)}.</span>
      </button>
      <LegalLink path="/legal/privacy#health" className="consent-more">Что это значит</LegalLink>
    </div>
  );
}

/**
 * Разовое окно для тех, кто пользуется приложением с до-согласийных времён: без отметки дальше
 * нельзя (обрабатывать эти данные без согласия закон не разрешает). Не согласен — пишет в бот,
 * данные удалим.
 */
export function ConsentGate() {
  const { data } = useHealthConsent();
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  const self = useIsSelf();
  const [busy, setBusy] = useState(false);
  if (!data || !data.required || data.health) return null;

  async function agree() {
    if (busy) return;
    setBusy(true);
    try {
      await api.giveHealthConsent();
      haptics.success();
      await qc.invalidateQueries({ queryKey: ['consent'] });
    } catch (e) {
      toast(errorText(e, 'Не получилось сохранить — попробуйте ещё раз'));
    } finally {
      setBusy(false);
    }
  }

  // в body, а не в экране: док живёт выше экрана и иначе остался бы незатемнённым поверх окна
  return createPortal(
    <div className="consent-gate">
      <div role="alertdialog" aria-modal="true" aria-labelledby="consent-title" className="consent-gate-card">
        <span className="consent-gate-icon"><Icon name="doc" size={22} /></span>
        <h2 id="consent-title">Нужна ваша отметка</h2>
        <p>
          По закону вес, замеры, травмы и самочувствие — сведения о здоровье, и обрабатывать их можно только с вашего
          согласия. Без них приложение не посчитает нагрузку и питание{self ? '' : ', а тренер их не увидит'}.
        </p>
        <p className="consent-gate-small">
          Отозвать согласие можно в любой момент: «Я» → «Настройки» → «Удалить аккаунт и данные». <LegalLink path="/legal/privacy#health">Подробнее</LegalLink>
        </p>
        <Button full onClick={() => void agree()} disabled={busy}>{busy ? 'Сохраняю…' : 'Даю согласие'}</Button>
      </div>
    </div>,
    document.body,
  );
}
