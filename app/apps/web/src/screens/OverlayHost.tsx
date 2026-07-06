import { useOverlay } from '../store/ui.js';
import { ExerciseDbPanel } from './panels/ExerciseDbPanel.js';
import { ProgressPanel } from './panels/ProgressPanel.js';
import { MeasurePanel } from './panels/MeasurePanel.js';
import { NutritionPanel } from './panels/NutritionPanel.js';
import { EditProfilePanel } from './panels/EditProfilePanel.js';
import { InvitePanel } from './panels/InvitePanel.js';
import { BillingPanel } from './panels/BillingPanel.js';
import { ReferralPanel } from './panels/ReferralPanel.js';
import { ProgressPhotosPanel } from './panels/ProgressPhotosPanel.js';
import { SchedulePanel } from './panels/SchedulePanel.js';
import { ProgressReportPanel } from './panels/ProgressReportPanel.js';
import { BroadcastPanel } from './panels/BroadcastPanel.js';
import { AiGeneratorSheet } from './sheets/AiGeneratorSheet.js';
import { TechniqueSheet } from './sheets/TechniqueSheet.js';
import { AttachVideoSheet } from './sheets/AttachVideoSheet.js';
import { CommentsSheet } from './sheets/CommentsSheet.js';
import { PastWorkoutSheet } from './sheets/PastWorkoutSheet.js';
import { PackagePanel } from './panels/PackagePanel.js';
import { AnalyticsPanel } from './panels/AnalyticsPanel.js';
import { ReportSheet } from './sheets/ReportSheet.js';
import { ProgramPanel } from './panels/ProgramPanel.js';
import { NotesPanel } from './panels/NotesPanel.js';

/** Renders the single active panel/sheet driven by the overlay store. */
export function OverlayHost() {
  const open = useOverlay((s) => s.open);
  return (
    <>
      {open === 'db' && <ExerciseDbPanel />}
      {open === 'progress' && <ProgressPanel />}
      {open === 'measure' && <MeasurePanel />}
      {open === 'nutrition' && <NutritionPanel />}
      {open === 'edit' && <EditProfilePanel />}
      {open === 'invite' && <InvitePanel />}
      {open === 'billing' && <BillingPanel />}
      {open === 'referral' && <ReferralPanel />}
      {open === 'photos' && <ProgressPhotosPanel />}
      {open === 'schedule' && <SchedulePanel />}
      {open === 'progressReport' && <ProgressReportPanel />}
      {open === 'broadcast' && <BroadcastPanel />}
      {open === 'ai' && <AiGeneratorSheet />}
      {open === 'tech' && <TechniqueSheet />}
      {open === 'attach' && <AttachVideoSheet />}
      {open === 'comments' && <CommentsSheet />}
      {open === 'past' && <PastWorkoutSheet />}
      {open === 'package' && <PackagePanel />}
      {open === 'analytics' && <AnalyticsPanel />}
      {open === 'report' && <ReportSheet />}
      {open === 'program' && <ProgramPanel />}
      {open === 'notes' && <NotesPanel />}
    </>
  );
}
