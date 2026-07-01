import type React from 'react';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import type { Sex, ExperienceLevel } from '@fit/shared';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Button, Segmented, Stepper, SectionTitle } from '../../components/ui.js';

export function EditProfilePanel() {
  const { ctx, close } = useOverlay();
  const clientId = ctx.clientId as string;
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();

  const { data: client } = useQuery({ queryKey: ['client', clientId], queryFn: () => api.getClient(clientId) });

  const [sex, setSex] = useState<Sex>('male');
  const [goal, setGoal] = useState('');
  const [level, setLevel] = useState<ExperienceLevel>('beginner');
  const [notes, setNotes] = useState('');
  const [weightKg, setWeightKg] = useState(80);

  useEffect(() => {
    if (!client) return;
    setSex(client.sex ?? 'male');
    setGoal(client.primaryGoal ?? '');
    setLevel(client.experienceLevel ?? 'beginner');
    setNotes(client.notes ?? '');
    setWeightKg(client.currentWeightKg ?? 80);
  }, [client]);

  async function save() {
    await api.updateClient(clientId, {
      sex,
      primaryGoal: goal,
      experienceLevel: level,
      notes,
      currentWeightKg: weightKg,
    });
    await qc.invalidateQueries({ queryKey: ['client', clientId] });
    await qc.invalidateQueries({ queryKey: ['readiness', clientId] });
    toast('Профиль сохранён ✓');
    close();
  }

  return (
    <Panel
      open
      onClose={close}
      closeGlyph="✕"
      title="Редактирование"
      subtitle="данные учитывает AI"
      right={
        <Button onClick={save} style={{ minHeight: 36, padding: '0 14px' }}>
          Сохранить
        </Button>
      }
    >
      <SectionTitle>👤 Пол</SectionTitle>
      <Segmented<Sex>
        value={sex}
        onChange={setSex}
        options={[
          { value: 'male', label: 'Мужчина' },
          { value: 'female', label: 'Женщина' },
        ]}
      />
      <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 6 }}>Определяет модель тела на карте восстановления.</div>

      <SectionTitle>🎯 Цель</SectionTitle>
      <input
        value={goal}
        onChange={(e) => setGoal(e.target.value)}
        placeholder="Например: набор мышечной массы"
        style={inputStyle}
      />

      <SectionTitle>📊 Уровень</SectionTitle>
      <Segmented<ExperienceLevel>
        value={level}
        onChange={setLevel}
        options={[
          { value: 'beginner', label: 'Новичок' },
          { value: 'intermediate', label: 'Средний' },
          { value: 'advanced', label: 'Продвинутый' },
        ]}
      />

      <SectionTitle>⚠ Ограничения / травмы</SectionTitle>
      <textarea
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        placeholder="Травмы, противопоказания, пожелания…"
        rows={4}
        style={{ ...inputStyle, resize: 'vertical', minHeight: 90 }}
      />

      <SectionTitle>⚖ Вес тела</SectionTitle>
      <Card style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ fontSize: 13, color: 'var(--text-dim)' }}>Для расчёта калорий</span>
        <Stepper value={weightKg} onStep={(d) => setWeightKg((w) => Math.max(0, w + d))} format={(v) => `${v} кг`} width={64} />
      </Card>
    </Panel>
  );
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '11px 14px',
  borderRadius: 12,
  border: '1px solid var(--line)',
  background: 'var(--surface)',
  color: 'var(--text)',
  fontSize: 14,
  fontFamily: 'inherit',
};
