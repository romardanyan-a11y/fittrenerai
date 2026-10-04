import { useState } from 'react';
import { useApp } from '../store/app.js';
import { Button, textFieldStyle, useEscLayer } from './ui.js';

/** Глобальный prompt-диалог (замена window.prompt), стилизован под тему. Монтируется один раз в App. */
export function PromptDialog() {
  const state = useApp((s) => s.promptState);
  const resolvePrompt = useApp((s) => s.resolvePrompt);
  // Esc — «Отмена»; шторка под окном остаётся открытой
  useEscLayer(!!state, () => resolvePrompt(null));

  if (!state) return null;
  return (
    <div
      onClick={() => resolvePrompt(null)}
      style={{
        position: 'fixed', top: 0, right: 0, bottom: 0, left: 0, zIndex: 1200, background: 'rgba(0,0,0,.55)',
        display: 'grid', placeItems: 'center', padding: 24, animation: 'fade-in .15s ease',
      }}
    >
      {/* key пересоздаёт локальный ввод при открытии нового prompt() — иначе текст
          предыдущего вызова просочился бы в следующий диалог. */}
      <PromptBody key={state.title + (state.defaultValue ?? '')} state={state} onResolve={resolvePrompt} />
    </div>
  );
}

function PromptBody({
  state, onResolve,
}: {
  state: { title: string; message?: string; placeholder?: string; defaultValue?: string; confirmLabel?: string; maxLength?: number; inputMode?: 'text' | 'decimal' | 'numeric'; multiline?: boolean; suggestions?: string[]; allowEmpty?: boolean };
  onResolve: (v: string | null) => void;
}) {
  const [text, setText] = useState(state.defaultValue ?? '');
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="prompt-title"
      onClick={(e) => e.stopPropagation()}
      style={{
        width: '100%', maxWidth: 320, background: 'var(--raised)', border: '1px solid var(--line)',
        borderRadius: 18, padding: 20, boxShadow: 'var(--shadow)', animation: 'pop-in .18s ease',
      }}
    >
      <div id="prompt-title" className="display" style={{ fontSize: 16, fontWeight: 700, marginBottom: state.message ? 6 : 12 }}>{state.title}</div>
      {state.message && <div style={{ fontSize: 13, color: 'var(--text-dim)', lineHeight: 1.5, marginBottom: 10 }}>{state.message}</div>}
      {state.multiline ? (
        <textarea
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={state.placeholder}
          maxLength={state.maxLength ?? 2000}
          rows={4}
          style={{ ...textFieldStyle, resize: 'vertical', minHeight: 90, marginBottom: state.suggestions?.length ? 10 : 16 }}
        />
      ) : (
        <input
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && text.trim()) onResolve(text.trim()); }}
          placeholder={state.placeholder}
          maxLength={state.maxLength ?? 200}
          inputMode={state.inputMode}
          style={{ ...textFieldStyle, marginBottom: 16 }}
        />
      )}
      {state.suggestions?.length ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 16 }}>
          {state.suggestions.map((sug) => (
            <button
              key={sug}
              type="button"
              onClick={() => setText((t) => (t.trim() ? `${t.trim()} ${sug}` : sug).slice(0, state.maxLength ?? 2000))}
              style={{ padding: '6px 10px', borderRadius: 999, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--text)', fontSize: 12.5, fontWeight: 600, textAlign: 'left' }}
            >
              {sug}
            </button>
          ))}
        </div>
      ) : null}
      <div style={{ display: 'flex', gap: 8 }}>
        <Button variant="surface" full onClick={() => onResolve(null)}>Отмена</Button>
        <Button full disabled={!text.trim() && !state.allowEmpty} onClick={() => onResolve(text.trim())}>
          {state.confirmLabel ?? 'Сохранить'}
        </Button>
      </div>
    </div>
  );
}
