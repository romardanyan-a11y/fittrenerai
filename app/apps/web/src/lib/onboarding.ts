/**
 * Анкета ещё не заполнена?
 *
 * Вынесено из ClientOnboardingScreen, чтобы App.tsx и ClientHomeScreen не тянули
 * 900+ строк экрана анкеты в стартовый бандл при каждом обычном открытии приложения.
 */
export function needsOnboarding(
  client: { primaryGoal?: string | null; experienceLevel?: string | null; environment?: string | null } | null | undefined,
): boolean {
  return client != null && (!client.primaryGoal || !client.experienceLevel || !client.environment);
}
