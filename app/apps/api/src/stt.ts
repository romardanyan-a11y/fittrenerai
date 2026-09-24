import { transcribeAudio } from './ai.js';

/**
 * Распознавание речи (Ф2.4, п.2 плана) — за флагом STT_PROVIDER на случай, если
 * provod.ai когда-нибудь подведёт. Сейчас реализован только provod: живой тест
 * (m4a и webm/opus, оба формата MediaRecorder — iOS и Android) прошёл с первого
 * раза через мультимодальный вход gemini-2.5-flash, поэтому запасной вариант из
 * плана (Yandex SpeechKit, отдельная регистрация) не понадобился — незачем
 * тащить неиспользуемую интеграцию. Если провод отвалится, здесь единственное
 * место, которое нужно менять.
 */
const PROVIDER = (process.env.STT_PROVIDER ?? 'provod').trim().toLowerCase();

export async function transcribe(buffer: Buffer, mime: string): Promise<{ text: string | null; model: string }> {
  if (PROVIDER !== 'provod') {
    console.error(`[stt] STT_PROVIDER=${PROVIDER} не реализован (есть только provod) — используем provod.ai`);
  }
  return transcribeAudio(buffer, mime);
}
