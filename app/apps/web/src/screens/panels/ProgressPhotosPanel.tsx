import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import type { ProgressPhoto } from '../../api/types.js';
import { photoUrl } from '../../lib/media.js';
import { errorText } from '../../lib/errors.js';
import { fmtDateShort } from '../../lib/dates.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Button, SectionTitle, EmptyState, Segmented } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';

/** Фото-прогресс клиента «до/после»: сетка снимков + режим сравнения двух фото. */
export function ProgressPhotosPanel({ clientId: ownId, embedded }: { clientId?: string; embedded?: boolean } = {}) {
  const { ctx, close } = useOverlay();
  const clientId = ownId ?? (ctx.clientId as string);
  const toast = useApp((s) => s.toast);
  const confirm = useApp((s) => s.confirm);
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);

  const { data: client } = useQuery({ queryKey: ['client', clientId], queryFn: () => api.getClient(clientId) });
  const { data: photos = [], isLoading } = useQuery({
    queryKey: ['photos', clientId],
    queryFn: () => api.getProgressPhotos(clientId),
  });

  // staged upload (после выбора файла показываем форму с весом/заметкой)
  const [staged, setStaged] = useState<File | null>(null);
  const [stagedUrl, setStagedUrl] = useState<string | null>(null);
  const [weight, setWeight] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  // один object URL на файл, не на каждый рендер — иначе он утекает при любом
  // изменении соседнего поля (вес/заметка), пока staged-файл не меняется.
  useEffect(() => {
    if (!staged) { setStagedUrl(null); return; }
    const url = URL.createObjectURL(staged);
    setStagedUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [staged]);

  // режим сравнения: выбираем до 2 фото
  const [compare, setCompare] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [viewer, setViewer] = useState<ProgressPhoto | null>(null);

  // правка метаданных открытого в просмотрщике фото
  const [editMeta, setEditMeta] = useState(false);
  const [mWeight, setMWeight] = useState('');
  const [mNote, setMNote] = useState('');
  const [mDate, setMDate] = useState('');
  const [savingMeta, setSavingMeta] = useState(false);

  function openEdit(p: ProgressPhoto) {
    setMWeight(p.weightKg != null ? String(p.weightKg) : '');
    setMNote(p.note ?? '');
    setMDate(p.takenAt.slice(0, 10));
    setEditMeta(true);
  }

  async function saveMeta() {
    if (!viewer) return;
    setSavingMeta(true);
    try {
      const w = mWeight.trim() ? Number(mWeight.replace(',', '.')) : null;
      await api.updateProgressPhoto(viewer.id, {
        weightKg: w != null && Number.isFinite(w) ? w : null,
        note: mNote.trim() || null,
        takenAt: mDate ? new Date(`${mDate}T12:00`).toISOString() : undefined,
      });
      await qc.invalidateQueries({ queryKey: ['photos', clientId] });
      toast('Данные обновлены ✓');
      setEditMeta(false);
      setViewer(null);
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить'));
    } finally {
      setSavingMeta(false);
    }
  }

  function onPickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = ''; // позволяем выбрать тот же файл снова
    if (!f) return;
    if (!f.type.startsWith('image/')) { toast('Нужен файл-изображение'); return; }
    setStaged(f);
    setWeight(client?.currentWeightKg ? String(client.currentWeightKg) : '');
    setNote('');
  }

  async function saveStaged() {
    if (!staged) return;
    setSaving(true);
    try {
      const w = weight.trim() ? Number(weight.replace(',', '.')) : undefined;
      await api.uploadProgressPhoto(clientId, staged, {
        weightKg: w != null && Number.isFinite(w) ? w : undefined,
        note: note.trim() || undefined,
      });
      await qc.invalidateQueries({ queryKey: ['photos', clientId] });
      toast('Фото добавлено ✓');
      setStaged(null); setWeight(''); setNote('');
    } catch (e) {
      const code = e instanceof Error ? e.message : '';
      toast(code === 'FILE_TOO_LARGE' ? 'Фото больше 20 МБ' : code === 'NO_TELEGRAM' ? 'Нужен вход через Telegram' : 'Не удалось загрузить фото');
    } finally {
      setSaving(false);
    }
  }

  async function remove(id: string) {
    const ok = await confirm({ title: 'Удалить фото?', message: 'Снимок будет удалён без возможности восстановить.' });
    if (!ok) return;
    try {
      await api.deleteProgressPhoto(id);
      await qc.invalidateQueries({ queryKey: ['photos', clientId] });
      setPicked((p) => p.filter((x) => x !== id));
      toast('Фото удалено');
    } catch (e) {
      toast(errorText(e, 'Не удалось удалить'));
    }
  }

  function togglePick(id: string) {
    setPicked((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 2) return [prev[1]!, id]; // держим максимум 2 (скользящее окно)
      return [...prev, id];
    });
  }

  const pickedPhotos = picked.map((id) => photos.find((p) => p.id === id)).filter(Boolean) as ProgressPhoto[];
  // два снимка — «шторкой» друг на друге (как наложение фото в Kahunas) или рядом
  const [view, setView] = useState<'slider' | 'side'>('slider');

  const compareBtn = photos.length >= 2 ? (
        <button
          onClick={() => { setCompare((v) => !v); setPicked([]); }}
          style={{ fontSize: 13, fontWeight: 700, color: compare ? 'var(--text)' : 'var(--text-dim)', background: 'none', border: 'none' }}
        >
          {compare ? 'Готово' : '⇄ Сравнить'}
        </button>
      ) : undefined;
  const body = (
    <>
      {embedded && compareBtn && <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>{compareBtn}</div>}
      <input ref={fileRef} type="file" accept="image/*" onChange={onPickFile} style={{ display: 'none' }} />

      {/* staged upload form */}
      {staged && stagedUrl && (
        <Card style={{ marginBottom: 12 }}>
          <div style={{ display: 'flex', gap: 12 }}>
            <img
              src={stagedUrl}
              alt="новое фото"
              style={{ width: 84, height: 84, borderRadius: 12, objectFit: 'cover', flexShrink: 0 }}
            />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input
                  value={weight}
                  onChange={(e) => setWeight(e.target.value)}
                  placeholder="Вес"
                  inputMode="decimal"
                  style={{ ...inputStyle, width: 80 }}
                />
                <span style={{ fontSize: 13, color: 'var(--text-mute)' }}>кг</span>
              </div>
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Заметка (необязательно)"
                style={{ ...inputStyle, marginTop: 8 }}
              />
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <Button variant="surface" full onClick={() => setStaged(null)} disabled={saving}>Отмена</Button>
            <Button full onClick={saveStaged} disabled={saving}>{saving ? 'Сохраняю…' : 'Сохранить'}</Button>
          </div>
        </Card>
      )}

      {/* compare panel */}
      {compare && (
        <Card style={{ marginBottom: 12, background: 'var(--surface-2)' }}>
          <div style={{ fontSize: 12, color: 'var(--text-mute)', marginBottom: 8 }}>
            Выберите два снимка для сравнения ({picked.length}/2)
          </div>
          {pickedPhotos.length === 2 && (
            <div style={{ marginBottom: 10 }}>
              <Segmented value={view} onChange={setView} options={[{ value: 'slider', label: 'Шторка' }, { value: 'side', label: 'Рядом' }]} />
            </div>
          )}
          {pickedPhotos.length === 2 && view === 'slider' ? (
            <SliderCompare
              before={photoUrl(pickedPhotos[0]!.fileId)}
              after={photoUrl(pickedPhotos[1]!.fileId)}
              beforeLabel={fmtDateShort(pickedPhotos[0]!.takenAt)}
              afterLabel={fmtDateShort(pickedPhotos[1]!.takenAt)}
            />
          ) : (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            {[0, 1].map((i) => {
              const p = pickedPhotos[i];
              return (
                <div key={i} style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-dim)', marginBottom: 4 }}>{i === 0 ? 'До' : 'После'}</div>
                  {p ? (
                    <>
                      <img src={photoUrl(p.fileId)} alt="" style={{ width: '100%', aspectRatio: '3/4', objectFit: 'cover', borderRadius: 10 }} />
                      <div style={{ fontSize: 11, marginTop: 4 }}>{fmtDateShort(p.takenAt)}{p.weightKg != null ? ` · ${String(p.weightKg).replace(".", ",")} кг` : ''}</div>
                    </>
                  ) : (
                    <div style={{ width: '100%', aspectRatio: '3/4', borderRadius: 10, border: '1px dashed var(--line)', display: 'grid', placeItems: 'center', color: 'var(--text-mute)', fontSize: 12 }}>—</div>
                  )}
                </div>
              );
            })}
          </div>
          )}
          {pickedPhotos.length === 2 && pickedPhotos[0]!.weightKg != null && pickedPhotos[1]!.weightKg != null && (
            <div style={{ textAlign: 'center', marginTop: 10, fontSize: 13, fontWeight: 700 }}>
              Δ веса: {weightDelta(pickedPhotos[0]!.weightKg!, pickedPhotos[1]!.weightKg!)}
            </div>
          )}
        </Card>
      )}

      {/* Пока снимков нет, «Добавить» живёт только в пустом состоянии: две кнопки
          с одним и тем же действием на пустом экране — это не забота, а шум. */}
      <SectionTitle
        action={!compare && photos.length > 0 ? (
          <button onClick={() => fileRef.current?.click()} style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 13, fontWeight: 700, color: 'var(--text)', background: 'none', border: 'none' }}>
            <Icon name="plus" size={14} strokeWidth={2.4} />
            Добавить
          </button>
        ) : undefined}
      >
        Снимки ({photos.length})
      </SectionTitle>

      {photos.length === 0 && !isLoading && (
        <EmptyState
          icon="camera"
          title="Пока нет фото"
          description="Добавьте первый снимок — дальше их можно будет сравнивать «до/после»."
          action={<Button full onClick={() => fileRef.current?.click()}>Добавить фото</Button>}
        />
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
        {photos.map((p) => {
          const idx = picked.indexOf(p.id);
          return (
            <div
              key={p.id}
              onClick={() => (compare ? togglePick(p.id) : setViewer(p))}
              style={{
                position: 'relative', borderRadius: 12, overflow: 'hidden', cursor: 'pointer',
                border: idx >= 0 ? '2px solid var(--text)' : '1px solid var(--line)', aspectRatio: '3/4',
              }}
            >
              <img src={photoUrl(p.fileId)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              {compare && idx >= 0 && (
                <span style={{ position: 'absolute', top: 4, left: 4, width: 20, height: 20, borderRadius: 6, background: 'var(--text)', color: 'var(--bg)', fontSize: 11, fontWeight: 800, display: 'grid', placeItems: 'center' }}>
                  {idx === 0 ? 'A' : 'B'}
                </span>
              )}
              <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: '10px 6px 4px', background: 'linear-gradient(to top, rgba(0,0,0,.7), transparent)', color: '#fff', fontSize: 'var(--t-xs)' }}>
                {fmtDateShort(p.takenAt)}{p.weightKg != null ? ` · ${p.weightKg}кг` : ''}
              </div>
            </div>
          );
        })}
      </div>

      {/* fullscreen viewer */}
      {viewer && (
        <div
          onClick={() => { setViewer(null); setEditMeta(false); }}
          style={{ position: 'fixed', top: 0, right: 0, bottom: 0, left: 0, background: 'rgba(0,0,0,.9)', zIndex: 100, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 16 }}
        >
          <img src={photoUrl(viewer.fileId)} alt="" style={{ maxWidth: '100%', maxHeight: editMeta ? '46vh' : '78vh', borderRadius: 12, objectFit: 'contain' }} />

          {editMeta ? (
            <div onClick={(e) => e.stopPropagation()} style={{ width: '100%', maxWidth: 320, marginTop: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input value={mWeight} onChange={(e) => setMWeight(e.target.value)} placeholder="Вес" inputMode="decimal" style={{ ...inputStyle, width: 90 }} />
                <span style={{ fontSize: 13, color: '#c4c7c9' }}>кг</span>
                <input type="date" value={mDate} onChange={(e) => setMDate(e.target.value)} style={{ ...inputStyle, flex: 1 }} />
              </div>
              <input value={mNote} onChange={(e) => setMNote(e.target.value)} placeholder="Заметка" style={inputStyle} />
              <div style={{ display: 'flex', gap: 8 }}>
                <Button variant="surface" full disabled={savingMeta} onClick={() => setEditMeta(false)}>Отмена</Button>
                <Button full disabled={savingMeta} onClick={saveMeta}>{savingMeta ? '…' : 'Сохранить'}</Button>
              </div>
            </div>
          ) : (
            <>
              <div style={{ color: '#fff', marginTop: 12, fontSize: 14, textAlign: 'center' }}>
                {fmtDateShort(viewer.takenAt)}{viewer.weightKg != null ? ` · ${String(viewer.weightKg).replace(".", ",")} кг` : ''}
                {viewer.note ? <div style={{ fontSize: 12, opacity: 0.8, marginTop: 4 }}>{viewer.note}</div> : null}
              </div>
              <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
                <button
                  onClick={(e) => { e.stopPropagation(); openEdit(viewer); }}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '10px 18px', borderRadius: 12, border: '1px solid rgba(255,255,255,.3)', background: 'transparent', color: '#fff', fontWeight: 700, fontSize: 14 }}
                >
                  <Icon name="edit" size={15} />
                  Изменить данные
                </button>
                <button
                  onClick={(e) => { e.stopPropagation(); remove(viewer.id); setViewer(null); }}
                  style={{ padding: '10px 18px', borderRadius: 12, border: '1px solid rgba(255,255,255,.3)', background: 'transparent', color: '#ff6b6b', fontWeight: 700, fontSize: 14 }}
                >
                  <Icon name="trash" size={14} />
                  Удалить
                </button>
              </div>
            </>
          )}
        </div>
      )}
        </>
  );
  // во вкладке «Прогресс» — без своей шапки
  if (embedded) return body;
  return (
    <Panel open onClose={close} title="Фото-прогресс" subtitle="снимки «до/после»" right={compareBtn}>
      {body}
    </Panel>
  );
}

/**
 * «До» и «после» в одной рамке: «после» открывается шторкой, граница — под пальцем.
 * Невидимый ползунок поверх снимков ловит жест по всей ширине и даёт доступность с клавиатуры.
 */
function SliderCompare({ before, after, beforeLabel, afterLabel }: { before: string; after: string; beforeLabel: string; afterLabel: string }) {
  const [pos, setPos] = useState(50);
  const tag: React.CSSProperties = { position: 'absolute', top: 8, padding: '3px 8px', borderRadius: 999, background: 'rgba(0,0,0,.55)', color: '#fff', fontSize: 11.5, fontWeight: 700 };
  return (
    <div style={{ position: 'relative', width: '100%', aspectRatio: '3/4', borderRadius: 12, overflow: 'hidden', background: 'var(--surface)' }}>
      <img src={before} alt="До" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />
      <img src={after} alt="После" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', clipPath: `inset(0 0 0 ${pos}%)` }} />
      <span aria-hidden style={{ position: 'absolute', top: 0, bottom: 0, left: `${pos}%`, width: 2, marginLeft: -1, background: '#fff', boxShadow: '0 0 8px rgba(0,0,0,.45)' }} />
      <span aria-hidden style={{ position: 'absolute', top: '50%', left: `${pos}%`, width: 34, height: 34, margin: '-17px 0 0 -17px', borderRadius: 999, background: '#fff', color: '#111', display: 'grid', placeItems: 'center', fontSize: 14, fontWeight: 800, boxShadow: '0 2px 10px rgba(0,0,0,.35)' }}>⇄</span>
      <span style={{ ...tag, left: 8 }}>До · {beforeLabel}</span>
      <span style={{ ...tag, right: 8 }}>После · {afterLabel}</span>
      <input
        type="range" min={0} max={100} value={pos}
        onChange={(e) => setPos(Number(e.target.value))}
        aria-label="Граница между «до» и «после»"
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', margin: 0, opacity: 0, cursor: 'ew-resize' }}
      />
    </div>
  );
}

function weightDelta(before: number, after: number): string {
  const d = Math.round((after - before) * 10) / 10;
  if (d === 0) return 'без изменений';
  return d > 0 ? `+${d} кг` : `${d} кг`;
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '9px 12px',
  borderRadius: 10,
  border: '1px solid var(--line)',
  background: 'var(--surface)',
  color: 'var(--text)',
  fontSize: 14,
  fontFamily: 'inherit',
};
