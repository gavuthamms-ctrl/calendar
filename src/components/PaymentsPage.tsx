import React, { useMemo, useState } from 'react';
import { CheckCircle2, Edit3, Plus, RotateCcw, Save, ShieldAlert, Trash2, X } from 'lucide-react';
import {
  CURRENCY_OPTIONS,
  CurrencyCode,
  PAYMENT_CATEGORIES,
  PaymentRecord,
  UserSettings,
} from '../types.ts';
import { formatCurrency, formatDisplayDate } from '../lib/reminderEngine.ts';
import { isValidIsoDate } from '../lib/dateUtils.ts';

interface PaymentsPageProps {
  payments: PaymentRecord[];
  settings: UserSettings;
  todayIso: string;
  onCreatePayment: (
    input: Omit<PaymentRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  onUpdatePayment: (
    id: string,
    input: Omit<PaymentRecord, 'id' | 'ownerId' | 'reminderId' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  onTogglePaid: (payment: PaymentRecord, newStatus: 'paid' | 'pending') => Promise<void>;
  onDeletePayment: (paymentId: string) => Promise<void>;
}

export const PaymentsPage: React.FC<PaymentsPageProps> = ({
  payments,
  settings,
  todayIso,
  onCreatePayment,
  onUpdatePayment,
  onTogglePaid,
  onDeletePayment,
}) => {
  const [monthFilter, setMonthFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'paid'>('all');
  const [showModal, setShowModal] = useState(false);
  const [editingPayment, setEditingPayment] = useState<PaymentRecord | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Modal form fields
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState(PAYMENT_CATEGORIES[0]);
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>(settings.currency);
  const [dueDate, setDueDate] = useState(todayIso);
  const [paymentStatus, setPaymentStatus] = useState<'paid' | 'pending'>('pending');
  const [paymentDate, setPaymentDate] = useState('');
  const [paymentReference, setPaymentReference] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyPaymentId, setBusyPaymentId] = useState<string | null>(null);

  const openAddModal = () => {
    setEditingPayment(null);
    setTitle('');
    setCategory(PAYMENT_CATEGORIES[0]);
    setAmount('');
    setCurrency(settings.currency);
    setDueDate(todayIso);
    setPaymentStatus('pending');
    setPaymentDate('');
    setPaymentReference('');
    setNotes('');
    setModalError(null);
    setShowModal(true);
  };

  const openEditModal = (pay: PaymentRecord) => {
    setEditingPayment(pay);
    setTitle(pay.title);
    setCategory(pay.category);
    setAmount(String(pay.amount));
    setCurrency(pay.currency);
    setDueDate(pay.dueDate);
    setPaymentStatus(pay.paymentStatus);
    setPaymentDate(pay.paymentDate);
    setPaymentReference(pay.paymentReference);
    setNotes(pay.notes);
    setModalError(null);
    setShowModal(true);
  };

  const handleRowAction = async (id: string, fn: () => Promise<void>) => {
    if (busyPaymentId) return;
    setBusyPaymentId(id);
    setActionError(null);
    try {
      await fn();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update payment record.');
    } finally {
      setBusyPaymentId(null);
    }
  };

  const handleModalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setModalError(null);
    if (!title.trim()) {
      setModalError('Please enter a payment title.');
      return;
    }
    if (!isValidIsoDate(dueDate)) {
      setModalError('Please enter a valid due date.');
      return;
    }
    if (paymentStatus === 'paid' && paymentDate && !isValidIsoDate(paymentDate)) {
      setModalError('Please enter a valid payment date.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        title: title.trim(),
        category,
        amount: Math.max(0, Number(amount) || 0),
        currency,
        dueDate,
        paymentDate: paymentStatus === 'paid' ? paymentDate || todayIso : '',
        paymentStatus,
        paymentReference: paymentReference.trim(),
        notes: notes.trim(),
      };
      if (editingPayment) {
        await onUpdatePayment(editingPayment.id, payload);
      } else {
        await onCreatePayment({ ...payload, reminderId: '' });
      }
      setShowModal(false);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Unable to save payment record.');
    } finally {
      setSaving(false);
    }
  };

  const filtered = useMemo(() => {
    return payments.filter((p) => {
      if (monthFilter && !p.dueDate.startsWith(monthFilter)) return false;
      if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
      if (statusFilter !== 'all' && p.paymentStatus !== statusFilter) return false;
      return true;
    });
  }, [payments, monthFilter, categoryFilter, statusFilter]);

  const totals = useMemo(() => {
    let pendingAmount = 0;
    let completedAmount = 0;
    let pendingCount = 0;
    let paidCount = 0;

    for (const p of filtered) {
      if (p.paymentStatus === 'paid') {
        completedAmount += p.amount;
        paidCount++;
      } else {
        pendingAmount += p.amount;
        pendingCount++;
      }
    }
    return { pendingAmount, completedAmount, pendingCount, paidCount };
  }, [filtered]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Payments &amp; Ledger
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Track insurance premiums, EMIs, credit cards, utilities, and permanent payment history.
          </p>
        </div>
        <button
          type="button"
          onClick={openAddModal}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Record Payment
        </button>
      </div>

      {actionError && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 px-4 py-3 text-xs text-rose-700 dark:text-rose-300"
        >
          {actionError}
        </div>
      )}

      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Pending Payment Amount</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
            {formatCurrency(totals.pendingAmount, settings.currency)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {totals.pendingCount} pending record{totals.pendingCount === 1 ? '' : 's'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Completed Payment Amount</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            {formatCurrency(totals.completedAmount, settings.currency)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {totals.paidCount} paid record{totals.paidCount === 1 ? '' : 's'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
          <div className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            <strong className="text-slate-900 dark:text-slate-100">Privacy Note:</strong> MyReminder tracks due
            dates, amounts, and reference receipts only. Never store bank passwords, card PINs, or OTPs.
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
          {(['all', 'pending', 'paid'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium capitalize transition-colors cursor-pointer ${
                statusFilter === st
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {st}
            </button>
          ))}
        </div>

        <select
          aria-label="Filter payments by category"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-800 dark:text-slate-200"
        >
          <option value="all">All Payment Categories</option>
          {PAYMENT_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <input
          type="month"
          aria-label="Filter payments by month"
          value={monthFilter}
          onChange={(e) => setMonthFilter(e.target.value)}
          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3 py-2 text-xs font-mono tabular-nums text-slate-800 dark:text-slate-200"
        />

        {(monthFilter || categoryFilter !== 'all' || statusFilter !== 'all') && (
          <button
            type="button"
            onClick={() => {
              setMonthFilter('');
              setCategoryFilter('all');
              setStatusFilter('all');
            }}
            className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
          >
            Clear filters
          </button>
        )}
      </div>

      {/* Payments Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-medium text-slate-800 dark:text-slate-200">No payment records found.</p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Payment reminders automatically appear here, or you can record a payment manually.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4 font-medium">Payment Title</th>
                  <th className="py-3 px-4 font-medium">Category</th>
                  <th className="py-3 px-4 font-medium">Due Date</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium text-right">Amount</th>
                  <th className="py-3 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                {filtered.map((pay) => (
                  <tr key={pay.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30 transition-colors">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{pay.title}</div>
                      {(pay.paymentReference || pay.notes) && (
                        <div className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-xs">
                          {pay.paymentReference ? `Ref: ${pay.paymentReference}` : pay.notes}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">{pay.category}</td>
                    <td className="py-3 px-4 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      <div>{formatDisplayDate(pay.dueDate, settings.dateFormat)}</div>
                      {pay.paymentDate && (
                        <div className="text-[11px] text-emerald-600 dark:text-emerald-400">
                          Paid {formatDisplayDate(pay.paymentDate, settings.dateFormat)}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <span
                        className={
                          pay.paymentStatus === 'paid'
                            ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                            : 'text-amber-600 dark:text-amber-400 font-medium'
                        }
                      >
                        {pay.paymentStatus === 'paid' ? 'Paid' : 'Pending'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {formatCurrency(pay.amount, pay.currency)}
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center justify-end gap-1">
                        {pay.paymentStatus === 'pending' ? (
                          <button
                            type="button"
                            disabled={busyPaymentId === pay.id}
                            onClick={() => void handleRowAction(pay.id, () => onTogglePaid(pay, 'paid'))}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Mark Paid
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busyPaymentId === pay.id}
                            onClick={() => void handleRowAction(pay.id, () => onTogglePaid(pay, 'pending'))}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Mark Pending
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyPaymentId === pay.id}
                          onClick={() => openEditModal(pay)}
                          className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                          aria-label={`Edit ${pay.title}`}
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        {confirmDeleteId === pay.id ? (
                          <button
                            type="button"
                            disabled={busyPaymentId === pay.id}
                            onClick={() => {
                              setConfirmDeleteId(null);
                              void handleRowAction(pay.id, () => onDeletePayment(pay.id));
                            }}
                            className="px-2 py-1 rounded bg-rose-600 text-white text-xs font-medium disabled:opacity-60 cursor-pointer"
                          >
                            Confirm
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busyPaymentId === pay.id}
                            onClick={() => setConfirmDeleteId(pay.id)}
                            className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-60 cursor-pointer"
                            aria-label={`Delete ${pay.title}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Payment Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {editingPayment ? 'Edit Payment Record' : 'Record New Payment'}
              </h2>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleModalSubmit} className="space-y-4">
              {modalError && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
                >
                  {modalError}
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Payment Title *
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., HDFC Credit Card Bill"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Category
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                  >
                    {PAYMENT_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Status
                  </label>
                  <select
                    value={paymentStatus}
                    onChange={(e) => setPaymentStatus(e.target.value as 'paid' | 'pending')}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                  >
                    <option value="pending">Pending</option>
                    <option value="paid">Paid</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Amount *
                  </label>
                  <input
                    type="number"
                    required
                    step="0.01"
                    min="0"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Currency
                  </label>
                  <select
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                  >
                    {CURRENCY_OPTIONS.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Due Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Payment Date
                  </label>
                  <input
                    type="date"
                    value={paymentDate}
                    disabled={paymentStatus !== 'paid'}
                    onChange={(e) => setPaymentDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 disabled:opacity-50"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Payment Reference (optional)
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={paymentReference}
                  onChange={(e) => setPaymentReference(e.target.value)}
                  placeholder="Receipt ID, UPI UTR, or policy number"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Notes
                </label>
                <textarea
                  rows={2}
                  maxLength={1000}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-60 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  {saving ? 'Saving...' : 'Save Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
