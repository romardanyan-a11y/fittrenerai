import { AdaptProgramPanel } from '../components/AdaptProgram.js';
import { lazy, Suspense } from 'react';
import { useOverlay } from '../store/ui.js';
// FirstProgramScreen и так в основном файле (первый вход занимающегося сам),
// поэтому без lazy: отдельного чанка у него всё равно не будет
import { NewProgramOverlay } from './FirstProgramScreen.js';

/**
 * Панели/шиты грузятся лениво: каждая — отдельный чанк, подтягивается только
 * когда пользователь её открывает. Главный бандл не тащит код всех 20+ экранов,
 * которые в конкретной сессии могут ни разу не понадобиться.
 */
const ExerciseDbPanel = lazy(() => import('./panels/ExerciseDbPanel.js').then((m) => ({ default: m.ExerciseDbPanel })));
const ProgressPanel = lazy(() => import('./panels/ProgressPanel.js').then((m) => ({ default: m.ProgressPanel })));
const BodyPanel = lazy(() => import('./panels/BodyPanel.js').then((m) => ({ default: m.BodyPanel })));
const ChatPanel = lazy(() => import('./panels/ChatPanel.js').then((m) => ({ default: m.ChatPanel })));
const CoachRecipesPanel = lazy(() => import('../components/Recipes.js').then((m) => ({ default: m.CoachRecipesPanel })));
const MeasurePanel = lazy(() => import('./panels/MeasurePanel.js').then((m) => ({ default: m.MeasurePanel })));
const NutritionPanel = lazy(() => import('./panels/NutritionPanel.js').then((m) => ({ default: m.NutritionPanel })));
const EditProfilePanel = lazy(() => import('./panels/EditProfilePanel.js').then((m) => ({ default: m.EditProfilePanel })));
const InvitePanel = lazy(() => import('./panels/InvitePanel.js').then((m) => ({ default: m.InvitePanel })));
const BillingPanel = lazy(() => import('./panels/BillingPanel.js').then((m) => ({ default: m.BillingPanel })));
const ReferralPanel = lazy(() => import('./panels/ReferralPanel.js').then((m) => ({ default: m.ReferralPanel })));
const PlateSheet = lazy(() => import('./sheets/PlateSheet.js').then((m) => ({ default: m.PlateSheet })));
const AnalysisSheet = lazy(() => import('./sheets/AnalysisSheet.js').then((m) => ({ default: m.AnalysisSheet })));
const ArticlePanel = lazy(() => import('./panels/ArticlePanel.js').then((m) => ({ default: m.ArticlePanel })));
const WorkoutBuilderPanel = lazy(() => import('./panels/WorkoutBuilderPanel.js').then((m) => ({ default: m.WorkoutBuilderPanel })));
const ProgressPhotosPanel = lazy(() => import('./panels/ProgressPhotosPanel.js').then((m) => ({ default: m.ProgressPhotosPanel })));
const SchedulePanel = lazy(() => import('./panels/SchedulePanel.js').then((m) => ({ default: m.SchedulePanel })));
const ProgressReportPanel = lazy(() => import('./panels/ProgressReportPanel.js').then((m) => ({ default: m.ProgressReportPanel })));
const BroadcastPanel = lazy(() => import('./panels/BroadcastPanel.js').then((m) => ({ default: m.BroadcastPanel })));
const AiGeneratorSheet = lazy(() => import('./sheets/AiGeneratorSheet.js').then((m) => ({ default: m.AiGeneratorSheet })));
const ImportSheet = lazy(() => import('./sheets/ImportSheet.js').then((m) => ({ default: m.ImportSheet })));
const WeekReviewPanel = lazy(() => import('../components/WeekReview.js').then((m) => ({ default: m.WeekReviewPanel })));
const WeeklyReportSheet = lazy(() => import('./sheets/WeeklyReportSheet.js').then((m) => ({ default: m.WeeklyReportSheet })));
const WeeklyReviewSheet = lazy(() => import('./sheets/WeeklyReviewSheet.js').then((m) => ({ default: m.WeeklyReviewSheet })));
const TechniqueSheet = lazy(() => import('./sheets/TechniqueSheet.js').then((m) => ({ default: m.TechniqueSheet })));
const AttachVideoSheet = lazy(() => import('./sheets/AttachVideoSheet.js').then((m) => ({ default: m.AttachVideoSheet })));
const PastWorkoutSheet = lazy(() => import('./sheets/PastWorkoutSheet.js').then((m) => ({ default: m.PastWorkoutSheet })));
const PackagePanel = lazy(() => import('./panels/PackagePanel.js').then((m) => ({ default: m.PackagePanel })));
const AnalyticsPanel = lazy(() => import('./panels/AnalyticsPanel.js').then((m) => ({ default: m.AnalyticsPanel })));
const ReportSheet = lazy(() => import('./sheets/ReportSheet.js').then((m) => ({ default: m.ReportSheet })));
const ProgramPanel = lazy(() => import('./panels/ProgramPanel.js').then((m) => ({ default: m.ProgramPanel })));
const NotesPanel = lazy(() => import('./panels/NotesPanel.js').then((m) => ({ default: m.NotesPanel })));
const AppearancePanel = lazy(() => import('./panels/AppearancePanel.js').then((m) => ({ default: m.AppearancePanel })));
const NewWorkoutSheet = lazy(() => import('./sheets/NewWorkoutSheet.js').then((m) => ({ default: m.NewWorkoutSheet })));
const QuickStartSheet = lazy(() => import('./sheets/QuickStartSheet.js').then((m) => ({ default: m.QuickStartSheet })));
const CalendarSheet = lazy(() => import('./sheets/CalendarSheet.js').then((m) => ({ default: m.CalendarSheet })));
const AvailabilityPanel = lazy(() => import('./panels/AvailabilityPanel.js').then((m) => ({ default: m.AvailabilityPanel })));
const BookingSheet = lazy(() => import('./sheets/BookingSheet.js').then((m) => ({ default: m.BookingSheet })));
const ExerciseStatsPanel = lazy(() => import('./panels/ExerciseStatsPanel.js').then((m) => ({ default: m.ExerciseStatsPanel })));
const GlossaryPanel = lazy(() => import('./panels/GlossaryPanel.js').then((m) => ({ default: m.GlossaryPanel })));
const CoachChatPanel = lazy(() => import('./panels/CoachChatPanel.js').then((m) => ({ default: m.CoachChatPanel })));

/** Renders the single active panel/sheet driven by the overlay store. */
export function OverlayHost() {
  const open = useOverlay((s) => s.open);
  return (
    <Suspense fallback={null}>
      {open === 'db' && <ExerciseDbPanel />}
      {open === 'progress' && <ProgressPanel />}
      {open === 'body' && <BodyPanel />}
      {open === 'chat' && <ChatPanel />}
      {open === 'recipes' && <CoachRecipesPanel />}
      {open === 'coach' && <CoachChatPanel />}
      {open === 'measure' && <MeasurePanel />}
      {open === 'nutrition' && <NutritionPanel />}
      {open === 'edit' && <EditProfilePanel />}
      {open === 'invite' && <InvitePanel />}
      {open === 'billing' && <BillingPanel />}
      {open === 'referral' && <ReferralPanel />}
      {open === 'builder' && <WorkoutBuilderPanel />}
      {open === 'articles' && <ArticlePanel />}
      {open === 'plates' && <PlateSheet />}
      {open === 'analysis' && <AnalysisSheet />}
      {open === 'photos' && <ProgressPhotosPanel />}
      {open === 'schedule' && <SchedulePanel />}
      {open === 'progressReport' && <ProgressReportPanel />}
      {open === 'broadcast' && <BroadcastPanel />}
      {open === 'ai' && <AiGeneratorSheet />}
      {open === 'import' && <ImportSheet />}
      {open === 'weekly-report' && <WeeklyReportSheet />}
      {open === 'week-recap' && <WeekReviewPanel />}
      {open === 'adapt-program' && <AdaptProgramPanel />}
      {open === 'weekly-review' && <WeeklyReviewSheet />}
      {open === 'tech' && <TechniqueSheet />}
      {open === 'attach' && <AttachVideoSheet />}
      {open === 'past' && <PastWorkoutSheet />}
      {open === 'package' && <PackagePanel />}
      {open === 'analytics' && <AnalyticsPanel />}
      {open === 'report' && <ReportSheet />}
      {open === 'program' && <ProgramPanel />}
      {open === 'notes' && <NotesPanel />}
      {open === 'quickStart' && <QuickStartSheet />}
      {open === 'newWorkout' && <NewWorkoutSheet />}
      {open === 'appearance' && <AppearancePanel />}
      {open === 'calendar' && <CalendarSheet />}
      {open === 'availability' && <AvailabilityPanel />}
      {open === 'booking' && <BookingSheet />}
      {open === 'newProgram' && <NewProgramOverlay />}
      {open === 'exercise-stats' && <ExerciseStatsPanel />}
      {open === 'glossary' && <GlossaryPanel />}
    </Suspense>
  );
}
