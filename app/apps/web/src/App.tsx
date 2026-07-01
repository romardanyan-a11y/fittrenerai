import { useEffect } from 'react';
import { Routes, Route, Navigate, useNavigate } from 'react-router-dom';
import { useApp } from './store/app.js';
import { api } from './api/index.js';
import { Toasts } from './components/Toasts.js';
import { OverlayHost } from './screens/OverlayHost.js';
import { ClientsScreen } from './screens/ClientsScreen.js';
import { ClientProfileScreen } from './screens/ClientProfileScreen.js';
import { WorkoutScreen } from './screens/WorkoutScreen.js';
import { ClientHomeScreen } from './screens/ClientHomeScreen.js';

export function App() {
  const setSession = useApp((s) => s.setSession);
  const session = useApp((s) => s.session);

  useEffect(() => {
    api.authenticate().then(setSession).catch(() => undefined);
  }, [setSession]);

  if (!session) {
    return (
      <div className="app-frame" style={{ display: 'grid', placeItems: 'center', minHeight: '100vh' }}>
        <div className="display" style={{ fontSize: 22, color: 'var(--volt)' }}>FitTrenerAI…</div>
      </div>
    );
  }

  return (
    <div className="app-frame">
      <AppRoutes />
      <OverlayHost />
      <Toasts />
    </div>
  );
}

function AppRoutes() {
  const viewRole = useApp((s) => s.viewRole);
  const isClient = viewRole === 'client';
  return (
    <Routes>
      <Route path="/" element={<Navigate to={isClient ? '/me' : '/clients'} replace />} />
      <Route path="/clients" element={<ClientsScreen />} />
      <Route path="/clients/:id" element={<ClientProfileScreen />} />
      <Route path="/clients/:id/workout" element={<WorkoutScreen />} />
      <Route path="/me" element={<ClientHomeScreen />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}

function NotFound() {
  const nav = useNavigate();
  return (
    <div className="screen" style={{ display: 'grid', placeItems: 'center' }}>
      <div style={{ textAlign: 'center' }}>
        <p style={{ color: 'var(--text-mute)' }}>Экран не найден</p>
        <button onClick={() => nav('/')} style={{ color: 'var(--volt)' }}>На главную</button>
      </div>
    </div>
  );
}
