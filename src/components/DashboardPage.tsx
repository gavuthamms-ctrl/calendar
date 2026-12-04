import React from 'react';
import {
  CustomCategory,
  NavPage,
  Reminder,
  UserSettings,
} from '../types.ts';
import { ReminderInput } from '../lib/firestoreService.ts';
import { TimelineGrid } from './timeline/TimelineGrid.tsx';
import { UpcomingCard } from './dashboard/UpcomingCard.tsx';
import { AttentionCard } from './dashboard/AttentionCard.tsx';
import { AssistantPanel } from './dashboard/AssistantPanel.tsx';

interface DashboardPageProps {
  firstName: string;
  reminders: Reminder[];
  customCategories: CustomCategory[];
  settings: UserSettings;
  todayIso: string;
  loading?: boolean;
  onNavigate: (page: NavPage, context?: { prefillDate?: string; isPayment?: boolean }) => void;
  onSelectReminder: (reminder: Reminder) => void;
  onRescheduleReminder: (reminder: Reminder, targetIsoDate: string) => Promise<void>;
  onComplete: (reminder: Reminder) => Promise<void>;
  onPostpone: (reminder: Reminder, days: number) => Promise<void>;
  onSnooze: (reminder: Reminder, hours: number) => Promise<void>;
  onCreateFromAssistant: (input: ReminderInput) => Promise<void>;
  onOpenQuickAdd: (prefillDate?: string) => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  firstName,
  reminders,
  customCategories,
  settings,
  todayIso,
  loading = false,
  onNavigate,
  onSelectReminder,
  onRescheduleReminder,
  onComplete,
  onPostpone,
  onSnooze,
  onCreateFromAssistant,
  onOpenQuickAdd,
}) => {
  return (
    <div className="space-y-6">
      {/* Main Hero: Planned Timeline Scheduler Card */}
      <TimelineGrid
        reminders={reminders}
        customCategories={customCategories}
        settings={settings}
        todayIso={todayIso}
        loading={loading}
        initialView="timeline"
        title="Planned Timeline"
        onSelectReminder={onSelectReminder}
        onRescheduleReminder={onRescheduleReminder}
        onAddOnDate={(iso) => onOpenQuickAdd(iso)}
        onViewAll={() => onNavigate('all-reminders')}
      />

      {/* Bottom Row: Three Calm, Purposeful SaaS Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
        <UpcomingCard
          reminders={reminders}
          settings={settings}
          todayIso={todayIso}
          loading={loading}
          onSelectReminder={onSelectReminder}
          onViewAll={() => onNavigate('upcoming')}
          onAddNew={() => onOpenQuickAdd(todayIso)}
        />

        <AttentionCard
          reminders={reminders}
          settings={settings}
          todayIso={todayIso}
          loading={loading}
          onSelectReminder={onSelectReminder}
          onComplete={onComplete}
          onPostpone={onPostpone}
          onSnooze={onSnooze}
          onViewAll={() => onNavigate('overdue')}
        />

        <AssistantPanel
          firstName={firstName}
          todayIso={todayIso}
          settings={settings}
          customCategories={customCategories}
          onNavigate={onNavigate}
          onOpenAddReminder={() => onOpenQuickAdd(todayIso)}
          onConfirmSaveReminder={onCreateFromAssistant}
        />
      </div>
    </div>
  );
};
