import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArcElement,
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Filler,
  Legend,
  LinearScale,
  LineElement,
  PointElement,
  Title,
  Tooltip,
} from 'chart.js';
import { Bar, Doughnut, Line } from 'react-chartjs-2';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import { PaymentRecord, Reminder, UserSettings } from '../types.ts';
import { diffCalendarDays, formatCurrency } from '../lib/reminderEngine.ts';

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  ArcElement,
  Title,
  Tooltip,
  Legend,
  Filler
);

interface ReportsPageProps {
  reminders: Reminder[];
  payments: PaymentRecord[];
  settings: UserSettings;
  todayIso: string;
}

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const CHART_COLORS = [
  '#2563EB',
  '#4F46E5',
  '#0EA5E9',
  '#10B981',
  '#F59E0B',
  '#EF4444',
  '#8B5CF6',
  '#14B8A6',
  '#64748B',
];

function escapeCsvCell(raw: unknown): string {
  const str = String(raw ?? '');
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

export const ReportsPage: React.FC<ReportsPageProps> = ({
  reminders,
  payments,
  settings,
  todayIso,
}) => {
  const [selectedYear, setSelectedYear] = useState(Number(todayIso.slice(0, 4)));
  const [selectedMonth, setSelectedMonth] = useState(todayIso.slice(0, 7));
  const userEditedPeriodRef = useRef(false);

  useEffect(() => {
    if (!userEditedPeriodRef.current) {
      setSelectedYear(Number(todayIso.slice(0, 4)));
      setSelectedMonth(todayIso.slice(0, 7));
    }
  }, [todayIso]);

  const monthlySummary = useMemo(() => {
    const monthReminders = reminders.filter((r) => r.dueDate.startsWith(selectedMonth));
    const monthPayments = payments.filter((p) => p.dueDate.startsWith(selectedMonth));

    let paidTotal = 0;
    let pendingTotal = 0;
    let overdueTotal = 0;

    for (const p of monthPayments) {
      if (p.paymentStatus === 'paid') {
        paidTotal += p.amount;
      } else {
        pendingTotal += p.amount;
        if (diffCalendarDays(todayIso, p.dueDate) < 0) {
          overdueTotal += p.amount;
        }
      }
    }

    const completedReminders = monthReminders.filter((r) => r.status === 'completed').length;
    const pendingReminders = monthReminders.filter((r) => r.status === 'pending').length;
    const overdueReminders = monthReminders.filter(
      (r) => r.status === 'pending' && diffCalendarDays(todayIso, r.dueDate) < 0
    ).length;

    return {
      totalReminders: monthReminders.length,
      completedReminders,
      pendingReminders,
      overdueReminders,
      paidTotal,
      pendingTotal,
      overdueTotal,
      monthPayments,
      monthReminders,
    };
  }, [reminders, payments, selectedMonth, todayIso]);

  // Yearly 12-month payment breakdown (Paid vs Pending)
  const yearlyChartData = useMemo(() => {
    const paidByMonth = Array(12).fill(0);
    const pendingByMonth = Array(12).fill(0);
    const yearPrefix = `${selectedYear}-`;

    for (const p of payments) {
      if (!p.dueDate.startsWith(yearPrefix)) continue;
      const monthIdx = Number(p.dueDate.slice(5, 7)) - 1;
      if (monthIdx < 0 || monthIdx > 11) continue;
      if (p.paymentStatus === 'paid') paidByMonth[monthIdx] += p.amount;
      else pendingByMonth[monthIdx] += p.amount;
    }

    return {
      labels: MONTH_LABELS,
      datasets: [
        {
          label: 'Paid',
          data: paidByMonth,
          backgroundColor: '#10B981',
          borderRadius: 6,
        },
        {
          label: 'Pending',
          data: pendingByMonth,
          backgroundColor: '#2563EB',
          borderRadius: 6,
        },
      ],
    };
  }, [payments, selectedYear]);

  // Category-wise payments for selected year
  const categoryChartData = useMemo(() => {
    const totals = new Map<string, number>();
    const yearPrefix = `${selectedYear}-`;

    for (const p of payments) {
      if (!p.dueDate.startsWith(yearPrefix)) continue;
      totals.set(p.category, (totals.get(p.category) || 0) + p.amount);
    }

    const entries = Array.from(totals.entries()).sort((a, b) => b[1] - a[1]);
    return {
      entries,
      data: {
        labels: entries.map(([cat]) => cat),
        datasets: [
          {
            data: entries.map(([, amt]) => amt),
            backgroundColor: entries.map((_, i) => CHART_COLORS[i % CHART_COLORS.length]),
            borderWidth: 0,
          },
        ],
      },
    };
  }, [payments, selectedYear]);

  // Yearly reminder activity trend
  const reminderTrendData = useMemo(() => {
    const counts = Array(12).fill(0);
    const yearPrefix = `${selectedYear}-`;
    for (const r of reminders) {
      if (!r.dueDate.startsWith(yearPrefix)) continue;
      const idx = Number(r.dueDate.slice(5, 7)) - 1;
      if (idx >= 0 && idx < 12) counts[idx]++;
    }
    return {
      labels: MONTH_LABELS,
      datasets: [
        {
          label: 'Scheduled Reminders',
          data: counts,
          borderColor: '#4F46E5',
          backgroundColor: 'rgba(79, 70, 229, 0.12)',
          fill: true,
          tension: 0.3,
        },
      ],
    };
  }, [reminders, selectedYear]);

  const exportCsv = () => {
    const headers = ['Title', 'Category', 'Due Date', 'Status', 'Payment Date', 'Currency', 'Amount', 'Reference', 'Notes'];
    const rows = payments.map((p) => [
      p.title,
      p.category,
      p.dueDate,
      p.paymentStatus,
      p.paymentDate || '',
      p.currency,
      String(p.amount),
      p.paymentReference || '',
      p.notes || '',
    ]);
    const csv = [headers, ...rows]
      .map((row) => row.map((cell) => escapeCsvCell(cell)).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `MyReminder_Report_${selectedMonth}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const exportExcel = () => {
    const escapeXml = (val: unknown) =>
      String(val ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');

    const buildSheet = (name: string, headers: string[], rows: (string | number)[][]) => {
      const headerXml = `<Row>${headers
        .map((h) => `<Cell><Data ss:Type="String">${escapeXml(h)}</Data></Cell>`)
        .join('')}</Row>`;
      const rowsXml = rows
        .map(
          (row) =>
            `<Row>${row
              .map((cell) =>
                typeof cell === 'number'
                  ? `<Cell><Data ss:Type="Number">${cell}</Data></Cell>`
                  : `<Cell><Data ss:Type="String">${escapeXml(cell)}</Data></Cell>`
              )
              .join('')}</Row>`
        )
        .join('');
      return `<Worksheet ss:Name="${escapeXml(name)}"><Table>${headerXml}${rowsXml}</Table></Worksheet>`;
    };

    const paymentsSheet = buildSheet(
      'Payments',
      ['Title', 'Category', 'Due Date', 'Status', 'Payment Date', 'Currency', 'Amount', 'Reference', 'Notes'],
      payments.map((p) => [
        p.title,
        p.category,
        p.dueDate,
        p.paymentStatus,
        p.paymentDate || '',
        p.currency,
        p.amount,
        p.paymentReference || '',
        p.notes || '',
      ])
    );

    const remindersSheet = buildSheet(
      'Reminders',
      ['Title', 'Category', 'Due Date', 'Due Time', 'Priority', 'Status', 'Repeat', 'Currency', 'Amount'],
      reminders.map((r) => [
        r.title,
        r.category,
        r.dueDate,
        r.dueTime,
        r.priority,
        r.status,
        r.repeatFrequency,
        r.currency,
        r.amount,
      ])
    );

    const workbookXml = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
${paymentsSheet}
${remindersSheet}
</Workbook>`;

    const blob = new Blob([workbookXml], { type: 'application/vnd.ms-excel;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `MyReminder_Analytics_${selectedYear}.xls`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const exportPdf = () => {
    const doc = new jsPDF();
    doc.setFontSize(16);
    doc.text('MyReminder — Financial & Reminder Report', 14, 18);
    doc.setFontSize(10);
    doc.text(`Month: ${selectedMonth} | Year: ${selectedYear} | Generated: ${todayIso}`, 14, 25);
    doc.text(
      `Paid (${selectedMonth}): ${formatCurrency(monthlySummary.paidTotal, settings.currency)}  |  Pending: ${formatCurrency(
        monthlySummary.pendingTotal,
        settings.currency
      )}  |  Overdue: ${formatCurrency(monthlySummary.overdueTotal, settings.currency)}`,
      14,
      32
    );

    autoTable(doc, {
      startY: 38,
      head: [['Title', 'Category', 'Due Date', 'Status', 'Amount']],
      body: payments.map((p) => [
        p.title,
        p.category,
        p.dueDate,
        p.paymentStatus.toUpperCase(),
        `${p.currency} ${p.amount.toLocaleString()}`,
      ]),
      styles: { fontSize: 8 },
    });

    doc.save(`MyReminder_Report_${selectedMonth}.pdf`);
  };

  const availableYears = Array.from({ length: 7 }, (_, i) => Number(todayIso.slice(0, 4)) - 2 + i);

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Reports &amp; Analytics
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Live database summaries of monthly payments, yearly cashflow, category distribution, and exports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="month"
            aria-label="Report month"
            value={selectedMonth}
            onChange={(e) => {
              userEditedPeriodRef.current = true;
              setSelectedMonth(e.target.value);
              if (e.target.value.length >= 4) setSelectedYear(Number(e.target.value.slice(0, 4)));
            }}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono tabular-nums text-slate-800 dark:text-slate-200"
          />
          <select
            aria-label="Report year"
            value={selectedYear}
            onChange={(e) => {
              userEditedPeriodRef.current = true;
              setSelectedYear(Number(e.target.value));
            }}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono tabular-nums text-slate-800 dark:text-slate-200"
          >
            {availableYears.map((yr) => (
              <option key={yr} value={yr}>
                {yr}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>
          <button
            type="button"
            onClick={exportExcel}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Excel
          </button>
          <button
            type="button"
            onClick={exportPdf}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5" />
            PDF Report
          </button>
        </div>
      </div>

      {/* Monthly KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Paid ({selectedMonth})</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            {formatCurrency(monthlySummary.paidTotal, settings.currency)}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Pending ({selectedMonth})</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-blue-600 dark:text-blue-400">
            {formatCurrency(monthlySummary.pendingTotal, settings.currency)}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Overdue ({selectedMonth})</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400">
            {formatCurrency(monthlySummary.overdueTotal, settings.currency)}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Monthly Completion</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {monthlySummary.completedReminders}/{monthlySummary.totalReminders}
          </div>
        </div>
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-4">
            Yearly Payment Overview ({selectedYear})
          </h2>
          <div className="h-[280px]">
            <Bar
              data={yearlyChartData}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { position: 'bottom' } },
                scales: { y: { beginAtZero: true } },
              }}
            />
          </div>
        </div>

        <div className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-4">
            Category-wise Payments ({selectedYear})
          </h2>
          {categoryChartData.entries.length === 0 ? (
            <div className="h-[280px] flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
              No payments recorded for {selectedYear}.
            </div>
          ) : (
            <div className="h-[280px] flex items-center justify-center">
              <Doughnut
                data={categoryChartData.data}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  plugins: { legend: { position: 'bottom' } },
                }}
              />
            </div>
          )}
        </div>

        <div className="lg:col-span-12 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-4">
            Monthly Reminder Volume ({selectedYear})
          </h2>
          <div className="h-[220px]">
            <Line
              data={reminderTrendData}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
