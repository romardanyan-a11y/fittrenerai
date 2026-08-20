import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import type { Sex, ExperienceLevel, Environment } from '@fit/shared';
import { errorText } from '../../lib/errors.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Button, Segmented, Stepper, SectionTitle, textFieldStyle } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';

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
  const [notes, setNotes] = useState('');
  const [weightKg, setWeightKg] = useState(80);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!client) return;
    setSex(client.sex ?? 'male');
    setGoal(client.primaryGoal ?? '');
    setLevel(client.experienceLevel ?? 'beginner');
    setEnvironment((client.environment as Environment) ?? 'gym');
    setNotes(client.notes ?? '');
    setWeightKg(client.currentWeightKg ?? 80);
  }, [client]);

  async function save() {
    if (saving) return; // защита от двойного тапа
    setSaving(true);
    try {
      await api.updateClient(clientId, {
        sex,
        primaryGoal: goal,
        experienceLevel: level,
        environment,
        notes,
        currentWeightKg: weightKg,
      });
      await qc.invalidateQueries({ queryKey: ['client', clientId] });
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
      title="Редактирование"
      subtitle="данные учитывает AI"
      right={
        <Button onClick={save} disabled={saving} style={{ minHeight: 36, padding: '0 14px' }}>
          {saving ? '…' : 'Сохранить'}
        </Button>
      }
    >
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

      <SectionTitle icon="warning">Ограничения / травмы</SectionTitle>
      <textarea
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        placeholder="Травмы, противопоказания, пожелания…"
        rows={4}
        style={{ ...textFieldStyle, resize: 'vertical', minHeight: 90 }}
      />

      <SectionTitle>Вес тела</SectionTitle>
      <Card style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ fontSize: 13, color: 'var(--text-dim)' }}>Для расчёта калорий</span>
        <Stepper value={weightKg} onStep={(d) => setWeightKg((w) => Math.max(0, w + d))} format={(v) => `${v} кг`} width={64} />
      </Card>
    </Panel>
  );
}

