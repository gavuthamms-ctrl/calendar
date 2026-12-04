import React from 'react';
import { CustomCategory, Reminder, UserSettings } from '../types.ts';
import { TimelineGrid } from './timeline/TimelineGrid.tsx';

interface CalendarPageProps {
  mode: 'monthly' | 'weekly';
  reminders: Reminder[];
  customCategories: CustomCategory[];
  settings: UserSettings;
  todayIso: string;
  initialSelectedDate?: string;
  loading?: boolean;
  onAddOnDate: (isoDate: string) => void;
  onSelectReminder: (reminder: Reminder) => void;
  onRescheduleReminder: (reminder: Reminder, targetIsoDate: string) => Promise<void>;
  onViewAll: () => void;
}

export const CalendarPage: React.FC<CalendarPageProps> = ({
  mode,
  reminders,
  customCategories,
  settings,
  todayIso,
  initialSelectedDate,
  loading = false,
  onAddOnDate,
  onSelectReminder,
  onRescheduleReminder,
  onViewAll,
}) => {
  return (
    <TimelineGrid
      key={`${mode}-${initialSelectedDate || 'default'}`}
      reminders={reminders}
      customCategories={customCategories}
      settings={settings}
      todayIso={todayIso}
      loading={loading}
      initialView={mode === 'monthly' ? 'month' : 'week'}
      initialAnchorDate={initialSelectedDate}
      title={mode === 'monthly' ? 'Calendar' : 'Weekly Schedule'}
      onSelectReminder={onSelectReminder}
      onRescheduleReminder={onRescheduleReminder}
      onAddOnDate={onAddOnDate}
      onViewAll={onViewAll}
    />
  );
};
