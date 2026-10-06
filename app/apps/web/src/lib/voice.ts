import { useEffect, useRef, useState } from 'react';
import { api } from '../api/index.js';
import { useApp } from '../store/app.js';
import { haptics } from '../platform/telegram.js';

/**
 * Голосовой ввод одной кнопкой: «нажал — говоришь — нажал». Где телефон умеет распознавать
 * речь сам (Chrome, Safari, webview Telegram), — им: быстрее и бесплатно. Где нет — пишем
 * звук и отдаём на распознавание серверу (до минуты). Текст приходит в onText.
 */

type SpeechRecognitionLike = {
  lang: string; interimResults: boolean; maxAlternatives: number;
  onresult: ((e: { results: { 0: { transcript: string } }[] }) => void) | null;
  onend: (() => void) | null; onerror: (() => void) | null;
  start: () => void; stop: () => void;
};
function speechRecognition(): (new () => SpeechRecognitionLike) | null {
  const w = window as unknown as Record<string, unknown>;
  return (w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null) as (new () => SpeechRecognitionLike) | null;
}
/** Telegram в браузере открывает приложение во вложенном окне — туда микрофон не пускают. */
function inFrame(): boolean {
  try { return window.self !== window.top; } catch { return true; }
}
const MIME = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/aac'];
const MAX_SEC = 60;

export function useVoiceInput(clientId: string, onText: (text: string) => void) {
  const toast = useApp((s) => s.toast);
  const [state, setState] = useState<'idle' | 'listening' | 'busy'>('idle');
  const [sec, setSec] = useState(0);
  const rec = useRef<SpeechRecognitionLike | null>(null);
  const media = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const stream = useRef<MediaStream | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;

  const SR = typeof window !== 'undefined' ? speechRecognition() : null;
  const canRecord = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
  const supported = !!SR || canRecord;

  const micDenied = () => toast(inFrame()
    ? 'Telegram в браузере не пускает к микрофону. Откройте приложение Telegram на телефоне — там голос работает.'
    : 'Микрофон недоступен: проверьте разрешение для браузера.');

  function cleanup() {
    if (timer.current) { clearInterval(timer.current); timer.current = null; }
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  }
  useEffect(() => () => { cleanup(); rec.current?.stop(); }, []);

  async function send(mime: string) {
    const blob = new Blob(chunks.current, { type: mime });
    chunks.current = [];
    if (!blob.size) { setState('idle'); return; }
    setState('busy');
    try {
      const { text } = await api.transcribeAudio(clientId, blob);
      if (text?.trim()) onTextRef.current(text.trim());
      else toast('Не расслышал — попробуй ещё раз');
    } catch {
      toast('Не удалось распознать — проверь соединение');
    } finally {
      setState('idle');
    }
  }

  async function start() {
    if (state !== 'idle') return;
    haptics.impact('light');
    if (SR) {
      const r = new SR();
      r.lang = 'ru-RU';
      r.interimResults = false;
      r.maxAlternatives = 1;
      r.onresult = (e) => {
        const said = Array.from({ length: (e.results as unknown as { length: number }).length }, (_, i) => e.results[i]!)
          .map((x) => x[0].transcript).join(' ').trim();
        if (said) onTextRef.current(said);
      };
      r.onend = () => setState('idle');
      r.onerror = () => { setState('idle'); micDenied(); };
      rec.current = r;
      setState('listening');
      r.start();
      return;
    }
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.current = s;
      const mime = MIME.find((m) => MediaRecorder.isTypeSupported(m));
      const m = new MediaRecorder(s, mime ? { mimeType: mime } : undefined);
      chunks.current = [];
      m.ondataavailable = (e) => { if (e.data.size > 0) chunks.current.push(e.data); };
      m.onstop = () => { void send(m.mimeType || 'audio/webm'); };
      media.current = m;
      m.start();
      setSec(0);
      setState('listening');
      timer.current = setInterval(() => {
        setSec((n) => {
          if (n + 1 >= MAX_SEC) stop();
          return n + 1;
        });
      }, 1000);
    } catch {
      setState('idle');
      micDenied();
    }
  }

  function stop() {
    if (rec.current) { rec.current.stop(); rec.current = null; return; }
    if (media.current && media.current.state !== 'inactive') media.current.stop();
    cleanup();
  }

  return { supported, listening: state === 'listening', busy: state === 'busy', sec, toggle: () => (state === 'listening' ? stop() : void start()) };
}
