import { useOverlay } from '../../store/ui.js';
import { Sheet, Card } from '../../components/ui.js';

/**
 * A6 — Видео к подходу. Загрузка/запись видео требует своего хранилища (S3/R2)
 * и пока в разработке. Честно показываем статус, не имитируя прикрепление.
 */
export function AttachVideoSheet() {
  const { close } = useOverlay();
  return (
    <Sheet open onClose={close} title="⏺ Видео к подходу">
      <Card style={{ textAlign: 'center', padding: 24 }}>
        <div style={{ fontSize: 38 }}>🎥</div>
        <div style={{ fontWeight: 800, fontSize: 15, marginTop: 10 }}>Скоро</div>
        <div style={{ fontSize: 13, color: 'var(--text-dim)', marginTop: 8, lineHeight: 1.5 }}>
          Запись видео техники и разбор от тренера появятся в ближайшем обновлении.
          Сейчас доступны эталонные анимации (кнопка «▶ Техника» на упражнении).
        </div>
      </Card>
    </Sheet>
  );
}
