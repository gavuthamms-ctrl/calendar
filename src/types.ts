export type CurrencyCode = 'INR' | 'USD' | 'EUR' | 'GBP' | 'AUD' | 'CAD' | 'SGD';
export type DateFormatOption = 'DD MMM YYYY' | 'YYYY-MM-DD' | 'MM/DD/YYYY' | 'DD/MM/YYYY';
export type ThemeMode = 'light' | 'dark' | 'system';
export type PriorityLevel = 'low' | 'medium' | 'high' | 'urgent';
export type ReminderStatus = 'pending' | 'completed' | 'cancelled';
export type RepeatFrequency =
  | 'none'
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'quarterly'
  | 'half-yearly'
  | 'yearly'
  | 'custom';

export type NotificationType =
  | 'countdown_7'
  | 'countdown_6'
  | 'countdown_5'
  | 'countdown_4'
  | 'countdown_3'
  | 'countdown_2'
  | 'countdown_1'
  | 'due_today'
  | 'overdue'
  | 'manual';

export type NotificationChannel = 'in_app' | 'browser' | 'push' | 'email';
export type NotificationDeliveryStatus = 'pending' | 'sent' | 'failed' | 'retried';
export type GoogleCalendarSyncStatus = 'synced' | 'pending' | 'error';
export type GlobalSyncStatus = 'synced' | 'syncing' | 'needs_reconnect' | 'offline';

export interface CalendarPullChange {
  reminderId: string;
  googleEventId: string;
  changeType: 'updated' | 'deleted';
  currentTitle: string;
  remoteTitle?: string;
  currentDueDate: string;
  remoteDueDate?: string;
  currentDueTime: string;
  remoteDueTime?: string;
  remoteUpdatedAt?: string;
}

export type NavPage =
  | 'dashboard'
  | 'add-reminder'
  | 'all-reminders'
  | 'calendar'
  | 'weekly'
  | 'payments'
  | 'upcoming'
  | 'overdue'
  | 'completed'
  | 'notifications'
  | 'reports'
  | 'profile'
  | 'settings';

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  photoURL?: string;
  phone?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserSettings {
  ownerId: string;
  defaultReminderTime: string;
  sevenDayReminderEnabled: boolean;
  dailyNotificationEnabled: boolean;
  overdueAlertsEnabled: boolean;
  emailNotifications: boolean;
  pushNotifications: boolean;
  inAppNotifications: boolean;
  timezone: string;
  dateFormat: DateFormatOption;
  currency: CurrencyCode;
  theme: ThemeMode;
  googleCalendarSyncEnabled?: boolean;
  googleCalendarId?: string;
  googleCalendarRemindersEnabled?: boolean;
  recreateDeletedEvents?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CustomCategory {
  id: string;
  ownerId: string;
  name: string;
  kind: 'payment' | 'activity';
  color: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Reminder {
  id: string;
  ownerId: string;
  title: string;
  description: string;
  category: string;
  isPayment: boolean;
  amount: number;
  currency: CurrencyCode;
  dueDate: string; // YYYY-MM-DD
  dueTime: string; // HH:mm
  timezone?: string; // IANA timezone, e.g. Asia/Kolkata
  version?: number; // Monotonic integer for optimistic concurrency
  priority: PriorityLevel;
  status: ReminderStatus;
  repeatFrequency: RepeatFrequency;
  customIntervalDays: number;
  recurringSeriesId: string;
  occurrenceNumber: number;
  sevenDayReminderEnabled: boolean;
  notifyBrowser: boolean;
  notifyPush: boolean;
  notifyEmail: boolean;
  notifyInApp: boolean;
  snoozedUntil?: string;
  completedAt?: string;
  notes: string;
  paymentReference?: string;
  attachmentName?: string;
  attachmentType?: string;
  attachmentSize?: number;
  attachmentDataUrl?: string;
  addToGoogleCalendar?: boolean;
  googleEventId?: string;
  googleSyncedAt?: string;
  googleSyncStatus?: GoogleCalendarSyncStatus;
  googleSyncError?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PaymentRecord {
  id: string;
  ownerId: string;
  reminderId: string;
  title: string;
  category: string;
  amount: number;
  currency: CurrencyCode;
  dueDate: string; // YYYY-MM-DD
  paymentDate: string; // YYYY-MM-DD or ''
  paymentStatus: 'paid' | 'pending';
  paymentReference: string;
  notes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface NotificationLog {
  id: string;
  ownerId: string;
  reminderId: string;
  reminderTitle: string;
  amount: number;
  currency: CurrencyCode;
  dueDate: string;
  notificationDate: string; // YYYY-MM-DD
  notificationType: NotificationType;
  channel: NotificationChannel;
  status: NotificationDeliveryStatus;
  message: string;
  retryCount: number;
  read: boolean;
  snoozedUntil?: string;
  errorDetail?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DeviceRecord {
  id: string;
  ownerId: string;
  deviceName: string;
  platform: string;
  browser: string;
  isStandalone: boolean;
  pushEnabled: boolean;
  lastSyncAt: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}


export const DEFAULT_REMINDER_CATEGORIES: string[] = [
  'Insurance',
  'Life Insurance',
  'Vehicle Insurance',
  'Health Insurance',
  'EMI and Loans',
  'Credit Card Payments',
  'Electricity Bills',
  'Water Bills',
  'Internet Bills',
  'Mobile Recharge',
  'Subscriptions',
  'Personal Activities',
  'College Activities',
  'Office Activities',
  'Medical Appointments',
  'Tax Payments',
  'Vehicle Renewal',
  'Other',
];

export const PAYMENT_CATEGORIES: string[] = [
  'Life Insurance',
  'Vehicle Insurance',
  'Health Insurance',
  'Insurance',
  'EMI and Loans',
  'Credit Card Payments',
  'Electricity Bills',
  'Water Bills',
  'Internet Bills',
  'Mobile Recharge',
  'Subscriptions',
  'Tax Payments',
  'Vehicle Renewal',
  'Other Payments',
];

export const CURRENCY_OPTIONS: { code: CurrencyCode; symbol: string; label: string; locale: string }[] = [
  { code: 'INR', symbol: '₹', label: 'Indian Rupee (₹)', locale: 'en-IN' },
  { code: 'USD', symbol: '$', label: 'US Dollar ($)', locale: 'en-US' },
  { code: 'EUR', symbol: '€', label: 'Euro (€)', locale: 'de-DE' },
  { code: 'GBP', symbol: '£', label: 'British Pound (£)', locale: 'en-GB' },
  { code: 'AUD', symbol: 'A$', label: 'Australian Dollar (A$)', locale: 'en-AU' },
  { code: 'CAD', symbol: 'C$', label: 'Canadian Dollar (C$)', locale: 'en-CA' },
  { code: 'SGD', symbol: 'S$', label: 'Singapore Dollar (S$)', locale: 'en-SG' },
];

export const COMMON_TIMEZONES: string[] = [
  'Asia/Kolkata',
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Dubai',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
];

export const DEFAULT_USER_SETTINGS: Omit<UserSettings, 'ownerId'> = {
  defaultReminderTime: '09:00',
  sevenDayReminderEnabled: true,
  dailyNotificationEnabled: true,
  overdueAlertsEnabled: true,
  emailNotifications: false,
  pushNotifications: true,
  inAppNotifications: true,
  timezone: 'Asia/Kolkata',
  dateFormat: 'DD MMM YYYY',
  currency: 'INR',
  theme: 'light',
  googleCalendarSyncEnabled: true,
  googleCalendarId: 'primary',
  googleCalendarRemindersEnabled: true,
  recreateDeletedEvents: true,
};

export interface QuickAddTemplate {
  label: string;
  category: string;
  isPayment: boolean;
  repeatFrequency: RepeatFrequency;
  priority: PriorityLevel;
  defaultTitle: string;
}

export const QUICK_ADD_TEMPLATES: QuickAddTemplate[] = [
  {
    label: 'Insurance Payment',
    category: 'Life Insurance',
    isPayment: true,
    repeatFrequency: 'yearly',
    priority: 'high',
    defaultTitle: 'Insurance Premium Renewal',
  },
  {
    label: 'Electricity Bill',
    category: 'Electricity Bills',
    isPayment: true,
    repeatFrequency: 'monthly',
    priority: 'medium',
    defaultTitle: 'Monthly Electricity Bill',
  },
  {
    label: 'EMI',
    category: 'EMI and Loans',
    isPayment: true,
    repeatFrequency: 'monthly',
    priority: 'high',
    defaultTitle: 'Monthly Loan EMI',
  },
  {
    label: 'Personal Task',
    category: 'Personal Activities',
    isPayment: false,
    repeatFrequency: 'none',
    priority: 'medium',
    defaultTitle: '',
  },
  {
    label: 'Appointment',
    category: 'Medical Appointments',
    isPayment: false,
    repeatFrequency: 'none',
    priority: 'high',
    defaultTitle: 'Scheduled Appointment',
  },
  {
    label: 'Other Reminder',
    category: 'Other',
    isPayment: false,
    repeatFrequency: 'none',
    priority: 'medium',
    defaultTitle: '',
  },
];
