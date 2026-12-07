import { useState } from 'react';
import api, { downloadPdf } from '../api';

export default function TransactionList({ list, onChange }) {
  const [search, setSearch] = useState('');
  const [month, setMonth] = useState('');
  const filtered = list.filter((transaction) => {
    const matchesText = `${transaction.category} ${transaction.description || ''} ${transaction.amount}`.toLowerCase().includes(search.toLowerCase());
    const matchesMonth = !month || new Date(transaction.date).toISOString().slice(0, 7) === month;
    return transaction.type === 'expense' && matchesText && matchesMonth;
  });

  const exportCsv = () => {
    const escape = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
    const rows = [['Date', 'Type', 'Category', 'Description', 'Amount'], ...filtered.map((transaction) => [new Date(transaction.date).toISOString().slice(0, 10), transaction.type, transaction.category, transaction.description, transaction.amount])];
    const blob = new Blob([rows.map((row) => row.map(escape).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'finance-transactions.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  const remove = async (id) => {
    if (!confirm('Delete this transaction?')) return;
    await api.delete(`/transactions/${id}`);
    onChange();
  };

  return (
    <div className="card p-5">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-semibold text-slate-700 dark:text-slate-100">Expense History</h2>
        <div className="flex items-center gap-3">
          <span className="text-xs font-medium text-slate-400 dark:text-slate-500">{filtered.length} / {list.length}</span>
          <button type="button" className="soft-button !px-3 !py-1.5" onClick={exportCsv}>Export CSV</button>
        </div>
      </div>

      <div className="mb-4 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
        <input className="input" aria-label="Search transactions" placeholder="Search description, category, amount" value={search} onChange={(event) => setSearch(event.target.value)} />
        <input className="input sm:!w-44" aria-label="Filter transactions by month" type="month" value={month} onChange={(event) => setMonth(event.target.value)} />
      </div>

      {filtered.length === 0 && <p className="py-10 text-center text-sm text-slate-400 dark:text-slate-500">No matching transactions</p>}

      <ul className="divide-y divide-slate-200 dark:divide-slate-700">
        {filtered.map((t) => (
          <li key={t._id} className="flex items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="truncate font-medium text-slate-800 dark:text-slate-100">{t.category}</p>
              <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                {new Date(t.date).toLocaleDateString('en-IN')} {t.description && `· ${t.description}`}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <span className={`font-semibold ${t.type === 'expense' ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                {t.type === 'expense' ? '-' : '+'}₹{t.amount.toLocaleString('en-IN')}
              </span>
              <button
                title="Download invoice"
                className="rounded-lg bg-indigo-50 px-2.5 py-1.5 text-xs font-medium text-indigo-700 transition hover:bg-indigo-100 dark:bg-indigo-500/10 dark:text-indigo-300 dark:hover:bg-indigo-500/20"
                onClick={() => downloadPdf(`/transactions/${t._id}/invoice`, `invoice-${t._id.slice(-8)}.pdf`)}
              >
                Invoice
              </button>
              <button className="text-xs text-slate-400 transition hover:text-rose-600 dark:hover:text-rose-400" onClick={() => remove(t._id)}>✕</button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
