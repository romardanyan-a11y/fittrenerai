import type {
  Client, CreateClient, ClientConstraint, MuscleReadiness, WorkoutSummary, Workout,
  BodyMeasurement, NutritionDay, ProgressSeries, Plan, Subscription, Exercise, Session,
  ParsedWorkout, GeneratedWorkout, GeneratedPlan, GenerateWorkoutRequest,
} from '@fit/shared';

/** Single contract for the data layer. `mock` (in-browser) and `live` (Fastify) both implement it. */
export interface Api {
  /* auth */
  authenticate(): Promise<Session>;

  /* clients */
  listClients(search?: string): Promise<Client[]>;
  getClient(id: string): Promise<Client>;
  createClient(input: CreateClient): Promise<Client>;
  updateClient(id: string, patch: Partial<Client>): Promise<Client>;
  getConstraints(clientId: string): Promise<ClientConstraint[]>;
  getReadiness(clientId: string): Promise<MuscleReadiness[]>;
  getRecentWorkouts(clientId: string): Promise<WorkoutSummary[]>;

  /* exercises */
  searchExercises(q?: string, category?: string): Promise<Exercise[]>;
  getExerciseHistory(exerciseId: string, clientId: string): Promise<{
    timesPerformed: number; bestE1rm: number | null; lastPerformances: { date: string; weight: number; reps: number; e1rm: number }[];
  }>;

  /* workouts */
  startWorkout(clientId: string): Promise<Workout>;
  getWorkout(id: string): Promise<Workout>;
  addExerciseToWorkout(workoutId: string, exerciseId: string): Promise<Workout>;
  saveWorkout(workout: Workout): Promise<Workout>;
  completeWorkout(workoutId: string): Promise<{ ok: true }>;

  /* measurements / nutrition / progress */
  getMeasurements(clientId: string): Promise<BodyMeasurement[]>;
  addMeasurement(clientId: string, m: Omit<BodyMeasurement, 'id'>): Promise<BodyMeasurement[]>;
  getNutrition(clientId: string): Promise<NutritionDay>;
  getProgress(clientId: string): Promise<ProgressSeries[]>;

  /* AI */
  parseWorkoutText(clientId: string, text: string): Promise<ParsedWorkout>;
  generateWorkout(req: GenerateWorkoutRequest): Promise<GeneratedWorkout | GeneratedPlan>;

  /* billing */
  getPlans(): Promise<Plan[]>;
  getSubscription(): Promise<Subscription>;
  createCheckout(planCode: string): Promise<{ checkoutUrl: string; paymentId: string; provider: string }>;

  /* telegram invite deeplink */
  getInvite(): Promise<{ code: string; deeplink: string; miniAppLink: string }>;

  /* meta */
  readonly mode: 'mock' | 'live';
  readonly aiLive: boolean;
}
