import { useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api/index.js';
import { useApp, useIsSelf } from '../store/app.js';
import { clearWebToken } from '../lib/webSession.js';
import { closeMiniApp, haptics, isTelegram } from '../platform/telegram.js';
import { errorText } from '../lib/errors.js';
import { Button, ListCard, ListRow } from './ui.js';
import { Icon } from './Icon.js';

/**
 * «Удалить аккаунт и данные» (152-ФЗ, ст. 14 и 21; политика, раздел 7) — последней карточкой «Я».
 * Клиент и занимающийся сам удаляют всё сами: окно «что сотрём», затем слово «удалить» — отменить
 * нельзя, поэтому два шага. Тренер — запросом владельцу: в его кабинете данные клиентов.
 */
function DangerIcon() {
  return (
    <span className="del-icon" aria-hidden>
      <Icon name="trash" size={17} />
    </span>
  );
}

export function DeleteAccountRow({ coach }: { coach?: boolean }) {
  const confirm = useApp((s) => s.confirm);
  const prompt = useApp((s) => s.prompt);
  const toast = useApp((s) => s.toast);
  const self = useIsSelf();
  const [done, setDone] = useState(false);

  async function deleteMine() {
    const ok = await confirm({
      title: 'Удалить аккаунт и все данные?',
      message: `Сотрём тренировки, программу, замеры, фото, питание, самочувствие и переписку${self ? '' : ' — и в кабинете тренера тоже'}. Это и отзыв согласия на сведения о здоровье. Вернуть будет нельзя.`,
      confirmLabel: 'Дальше',
    });
    if (!ok) return;
    const word = await prompt({
      title: 'Напишите «удалить»',
      message: 'Чтобы всё не стёрлось случайным касанием.',
      placeholder: 'удалить',
      confirmLabel: 'Удалить',
    });
    if (word == null) return;
    if (word.trim().toLowerCase() !== 'удалить') { toast('Не удалили: нужно написать слово «удалить»'); return; }
    try {
      await api.deleteMyData(word.trim());
      haptics.success();
      clearWebToken();
      setDone(true);
    } catch (e) {
      toast(errorText(e, 'Не получилось удалить — попробуйте ещё раз'));
    }
  }

  async function requestCoach() {
    const ok = await confirm({
      title: 'Удалить аккаунт тренера?',
      message: 'В вашем кабинете — данные клиентов, поэтому удаляем по запросу: ответим в течение 10 рабочих дней. Перед удалением предупредите клиентов — их история у вас удалится вместе с кабинетом.',
      confirmLabel: 'Отправить запрос',
    });
    if (!ok) return;
    try {
      await api.requestAccountDeletion();
      toast('Запрос отправлен — бот пришлёт подтверждение');
    } catch (e) {
      toast(errorText(e));
    }
  }

  return (
    <>
      <ListCard>
        <ListRow first onClick={() => void (coach ? requestCoach() : deleteMine())}>
          <DangerIcon />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>Удалить аккаунт и данные</div>
            <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>
              {coach ? 'по запросу: в кабинете данные клиентов' : 'всё о тебе и отзыв согласия — сразу'}
            </div>
          </div>
          <Icon name="chevron" size={16} color="var(--text-mute)" />
        </ListRow>
      </ListCard>
      {done && createPortal(
        <div className="consent-gate">
          <div role="alertdialog" aria-modal="true" aria-labelledby="deleted-title" className="consent-gate-card">
            <span className="consent-gate-icon"><Icon name="check" size={22} /></span>
            <h2 id="deleted-title">Данные удалены</h2>
            {/* клиенту — на «ты», как везде у клиента; тренеру — на «вы» */}
            <p>{coach
              ? 'Аккаунт и всё, что о вас хранилось в Setly, стёрты. Сообщения и фото в вашем чате с ботом Telegram хранятся у вас — их можно удалить в самом чате.'
              : 'Аккаунт и всё, что о тебе хранилось в Setly, стёрты. Сообщения и фото в твоём чате с ботом Telegram хранятся у тебя — их можно удалить в самом чате.'}</p>
            <p className="consent-gate-small">{coach ? 'Захотите вернуться — откройте Setly снова и начните с чистого листа.' : 'Захочешь вернуться — открой Setly снова и начни с чистого листа.'}</p>
            <Button full onClick={() => { if (isTelegram()) closeMiniApp(); else window.location.replace('/'); }}>
              {isTelegram() ? 'Закрыть' : 'На главную'}
            </Button>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
