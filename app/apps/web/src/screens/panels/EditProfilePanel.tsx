import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import type { Sex, ExperienceLevel, Environment, TrainFormat } from '@fit/shared';
import { errorText } from '../../lib/errors.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Button, Segmented, Stepper, SectionTitle, textFieldStyle, Avatar } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';
import { photoUrl } from '../../lib/media.js';
import { ConstraintsEditor } from '../../components/ConstraintsEditor.js';
import { TRAIN_FORMAT_INFO, TRAIN_FORMAT_ORDER } from '../../lib/trainFormat.js';

export function EditProfilePanel() {
  const { ctx, close } = useOverlay();
  const clientId = ctx.clientId as string;
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();

  const { data: client } = useQuery({ queryKey: ['client', clientId], queryFn: () => api.getClient(clientId) });

  const [sex, setSex] = useState<Sex>('male');
  const [goal, setGoal] = useState('');
  const [level, setLevel] = useState<ExperienceLevel>('beginner');
  const [environment, setEnvironment] = useState<Environment>('gym');
  // формат занятий отмечает тренер: от него зависит подсказка в карточке и в списке
  const [format, setFormat] = useState<TrainFormat | null>(null);
  const [weightKg, setWeightKg] = useState(80);
  // имя, дата рождения и рост — раньше тренер не мог поправить даже опечатку в имени
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [birth, setBirth] = useState('');
  const [heightCm, setHeightCm] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!client) return;
    setSex(client.sex ?? 'male');
    setGoal(client.primaryGoal ?? '');
    setLevel(client.experienceLevel ?? 'beginner');
    setEnvironment((client.environment as Environment) ?? 'gym');
    setFormat(client.anketa?.trainFormat ?? null);
    setWeightKg(client.currentWeightKg ?? 80);
    setFirstName(client.fullName.split(' ')[0] ?? '');
    setLastName(client.fullName.split(' ').slice(1).join(' '));
    setBirth(client.birthDate?.slice(0, 10) ?? '');
    setHeightCm(client.heightCm ?? null);
  }, [client]);

  async function onPickAvatar(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) { toast('Фото больше 20 МБ'); return; }
    setAvatarBusy(true);
    try {
      await api.uploadClientAvatar(clientId, file);
      await qc.invalidateQueries({ queryKey: ['client', clientId] });
      await qc.invalidateQueries({ queryKey: ['clients'] });
      toast('Фото обновлено ✓');
    } catch (err) {
      toast(errorText(err, 'Не удалось загрузить фото'));
    } finally {
      setAvatarBusy(false);
    }
  }

  async function removeAvatar() {
    setAvatarBusy(true);
    try {
      await api.deleteClientAvatar(clientId);
      await qc.invalidateQueries({ queryKey: ['client', clientId] });
      await qc.invalidateQueries({ queryKey: ['clients'] });
    } finally {
      setAvatarBusy(false);
    }
  }

  async function save() {
    if (saving) return; // защита от двойного тапа
    setSaving(true);
    try {
      const fullName = `${firstName.trim()} ${lastName.trim()}`.trim();
      await api.updateClient(clientId, {
        ...(fullName ? { fullName } : {}),
        birthDate: birth || null,
        heightCm,
        sex,
        primaryGoal: goal,
        experienceLevel: level,
        environment,
        currentWeightKg: weightKg,
        ...(format ? { anketa: { trainFormat: format } } : {}),
      });
      await qc.invalidateQueries({ queryKey: ['client', clientId] });
      await qc.invalidateQueries({ queryKey: ['clients'] });
      await qc.invalidateQueries({ queryKey: ['readiness', clientId] });
      toast('Профиль сохранён ✓');
      close();
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить профиль'));
      setSaving(false);
    }
  }

  return (
    <Panel
      open
      onClose={close}
      // «Редактирование» одним словом не влезало рядом с «Сохранить» на 320px
      title="Данные клиента"
      subtitle="их учитывает ИИ"
      right={
        <Button onClick={save} disabled={saving} style={{ minHeight: 36, padding: '0 14px' }}>
          {saving ? '…' : 'Сохранить'}
        </Button>
      }
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
        <Avatar
          name={client?.fullName ?? '?'}
          size={56}
          src={client?.avatarFileId ? photoUrl(client.avatarFileId) : null}
        />
        <div style={{ display: 'flex', gap: 8 }}>
          <Button variant="surface" disabled={avatarBusy} onClick={() => avatarInputRef.current?.click()} style={{ minHeight: 36, padding: '0 12px', fontSize: 12.5 }}>
            {avatarBusy ? '…' : 'Сменить фото'}
          </Button>
          {client?.avatarFileId && (
            <Button variant="surface" disabled={avatarBusy} onClick={removeAvatar} style={{ minHeight: 36, padding: '0 12px', fontSize: 12.5, color: 'var(--fatigued)' }}>
              Убрать
            </Button>
          )}
        </div>
        <input ref={avatarInputRef} type="file" accept="image/*" onChange={onPickAvatar} style={{ display: 'none' }} />
      </div>

      <SectionTitle icon="user">Имя и фамилия</SectionTitle>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8 }}>
        <input value={firstName} onChange={(e) => setFirstName(e.target.value.slice(0, 60))} placeholder="Имя" aria-label="Имя" style={textFieldStyle} />
        <input value={lastName} onChange={(e) => setLastName(e.target.value.slice(0, 60))} placeholder="Фамилия" aria-label="Фамилия" style={textFieldStyle} />
      </div>

      <SectionTitle icon="gift">Дата рождения</SectionTitle>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <input
          type="date"
          value={birth}
          min="1920-01-01"
          max={new Date(Date.now() - 10 * 365.25 * 86_400_000).toISOString().slice(0, 10)}
          onChange={(e) => setBirth(e.target.value)}
          aria-label="Дата рождения"
          style={{ ...textFieldStyle, width: 170 }}
        />
        <span style={{ fontSize: 12.5, color: 'var(--text-mute)', lineHeight: 1.4 }}>возраст — для восстановления, дата — чтобы поздравить</span>
      </div>

      <SectionTitle icon="user">Пол</SectionTitle>
      <Segmented<Sex>
        value={sex}
        onChange={setSex}
        options={[
          { value: 'male', label: 'Мужчина' },
          { value: 'female', label: 'Женщина' },
        ]}
      />
      <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 6 }}>Определяет модель тела на карте восстановления.</div>

      <SectionTitle icon="target">Цель</SectionTitle>
      <input
        value={goal}
        onChange={(e) => setGoal(e.target.value)}
        placeholder="Например: набор мышечной массы"
        style={textFieldStyle}
      />

      <SectionTitle icon="chart">Уровень</SectionTitle>
      <Segmented<ExperienceLevel>
        value={level}
        onChange={setLevel}
        options={[
          { value: 'beginner', label: 'Новичок' },
          { value: 'intermediate', label: 'Средний' },
          { value: 'advanced', label: 'Продвинутый' },
        ]}
      />

      <SectionTitle icon="video">Формат занятий</SectionTitle>
      <Segmented<TrainFormat>
        value={format ?? ('' as TrainFormat)}
        onChange={setFormat}
        options={TRAIN_FORMAT_ORDER.map((f) => ({ value: f, label: TRAIN_FORMAT_INFO[f].label }))}
      />
      <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 6 }}>
        {format ? TRAIN_FORMAT_INFO[format].hint : 'Отметьте, как вы работаете с клиентом: вместе в зале, онлайн или вперемешку.'}
      </div>

      <SectionTitle icon="pin">Где тренируется</SectionTitle>
      <Segmented<Environment>
        value={environment}
        onChange={setEnvironment}
        options={[
          { value: 'gym', label: 'Зал' },
          { value: 'studio', label: 'Студия' },
          { value: 'home', label: 'Дом' },
        ]}
      />
      <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 6 }}>Влияет на подбор упражнений в программах и AI-генерации.</div>

      <SectionTitle icon="warning">Травмы и ограничения</SectionTitle>
      {/* сохраняются сразу, не по «Сохранить»: каждая запись — отдельная строка в базе */}
      <ConstraintsEditor clientId={clientId} />

      <SectionTitle>Вес и рост</SectionTitle>
      <Card style={{ padding: '6px 14px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '6px 0' }}>
          <span style={{ fontSize: 13, color: 'var(--text-dim)' }}>Вес тела — для калорий и рабочих весов</span>
          <Stepper value={weightKg} onStep={(d) => setWeightKg((w) => Math.max(0, w + d))} format={(v) => `${v} кг`} width={64} />
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '6px 0', borderTop: '1px solid var(--line-2)' }}>
          <span style={{ fontSize: 13, color: 'var(--text-dim)' }}>Рост — для нормы калорий</span>
          <Stepper value={heightCm ?? 170} onStep={(d) => setHeightCm((h) => Math.min(215, Math.max(130, (h ?? 170) + d)))} format={(v) => `${v} см`} width={64} />
        </div>
      </Card>
    </Panel>
  );
}

