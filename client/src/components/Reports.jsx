import { useEffect, useState } from 'react';
import api, { downloadPdf } from '../api';

const money = (amount) => `₹${Number(amount || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const today = new Date().toISOString().slice(0, 10);

export default function Reports() {
  const [period, setPeriod] = useState('month');
  const [date, setDate] = useState(today);
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setReport(null);
    setLoading(true);
    setError('');
    const query = period === 'year' ? `year=${date.slice(0, 4)}` : `period=${period}&date=${date}`;
    api.get(`/transactions/report/summary?${query}`)
      .then(({ data }) => { if (active) setReport(data); })
      .catch((requestError) => { if (active) setError(requestError.response?.data?.message || 'Could not load report.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [period, date]);

  const start = report ? new Date(report.start) : null;
  const end = report ? new Date(new Date(report.end).getTime() - 1) : null;
  const rangeLabel = start && end
    ? `${start.toLocaleDateString('en-IN')} – ${end.toLocaleDateString('en-IN')}`
    : '';
  const reportReady = period === 'year'
    ? report?.year === Number(date.slice(0, 4)) && Array.isArray(report.monthly)
    : report?.period === period && Array.isArray(report.transactions);

  const download = () => {
    const query = period === 'week' ? `week=${date}` : period === 'year' ? `year=${date.slice(0, 4)}` : `month=${date.slice(0, 7)}`;
    const suffix = period === 'week' ? `week-${date}` : period === 'year' ? `year-${date.slice(0, 4)}` : `month-${date.slice(0, 7)}`;
    downloadPdf(`/transactions/report/pdf?${query}`, `statement-${suffix}.pdf`);
  };

  return (
    <div className="space-y-5">
      <section className="card flex flex-wrap items-end justify-between gap-4 p-5">
        <div className="flex flex-wrap gap-3">
          <label className="text-sm font-medium text-slate-600 dark:text-slate-300">Report period
            <select className="input mt-1 !w-40" value={period} onChange={(event) => setPeriod(event.target.value)}>
              <option value="week">Weekly</option>
              <option value="month">Monthly</option>
              <option value="year">Yearly</option>
            </select>
          </label>
          <label className="text-sm font-medium text-slate-600 dark:text-slate-300">{period === 'week' ? 'Choose a date in the week' : period === 'year' ? 'Choose a year' : 'Choose a month'}
            {period === 'year' ? <select className="input mt-1 !w-40" value={date.slice(0, 4)} onChange={(event) => setDate(`${event.target.value}-01-01`)}>{Array.from({ length: 8 }, (_, index) => new Date().getFullYear() - index).map((year) => <option key={year} value={year}>{year}</option>)}</select> : <input className="input mt-1 !w-52" type={period === 'week' ? 'date' : 'month'} value={period === 'week' ? date : date.slice(0, 7)} onChange={(event) => setDate(period === 'week' ? event.target.value : `${event.target.value}-01`)} />}
          </label>
        </div>
        <button className="btn" onClick={download}>Download {period} PDF</button>
      </section>
      {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
      {loading && <p role="status" className="text-sm text-slate-500 dark:text-slate-400">Loading report…</p>}
      {reportReady && <>
        <p className="text-sm font-medium text-slate-500 dark:text-slate-400">{period === 'week' ? 'Week' : period === 'year' ? 'Year' : 'Month'} · {period === 'year' ? report.year : rangeLabel}</p>
        <section className="grid gap-4 sm:grid-cols-3">
          {[
            ['Income', report.income, 'text-emerald-600'],
            ['Expenses', report.expense, 'text-rose-600'],
            ['Savings', report.savings, 'text-indigo-600'],
          ].map(([label, amount, color]) => (
            <div key={label} className="card p-5"><p className="text-sm text-slate-500 dark:text-slate-400">{label}</p><p className={`mt-2 text-2xl font-bold ${color}`}>{money(amount)}</p></div>
          ))}
        </section>
        <section className="card overflow-x-auto p-5">
          <h2 className="mb-4 text-lg font-semibold text-slate-800 dark:text-white">{period === 'year' ? `Monthly breakdown for ${report.year}` : `Transactions in this ${period}`}</h2>
          {period === 'year' ? <table className="w-full min-w-[32rem] text-left text-sm">
            <thead className="text-xs uppercase text-slate-500"><tr><th className="py-2">Month</th><th className="py-2 text-right">Income</th><th className="py-2 text-right">Expenses</th><th className="py-2 text-right">Savings</th></tr></thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-700">{report.monthly.map((month) => <tr key={month.month}><th className="py-3 font-medium text-slate-700 dark:text-slate-200">{new Date(`${month.month}-02`).toLocaleDateString('en-IN', { month: 'long' })}</th><td className="py-3 text-right text-emerald-600">{money(month.income)}</td><td className="py-3 text-right text-rose-600">{money(month.expense)}</td><td className="py-3 text-right text-slate-700 dark:text-slate-200">{money(month.income - month.expense)}</td></tr>)}</tbody>
          </table> : report.transactions.length === 0 ? <p className="py-6 text-sm text-slate-500 dark:text-slate-400">No transactions in this period.</p> : <table className="w-full min-w-[32rem] text-left text-sm">
            <thead className="text-xs uppercase text-slate-500"><tr><th className="py-2">Date</th><th className="py-2">Category</th><th className="py-2">Type</th><th className="py-2 text-right">Amount</th></tr></thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-700">{report.transactions.map((transaction) => <tr key={transaction._id}><td className="py-3 text-slate-500 dark:text-slate-400">{new Date(transaction.date).toLocaleDateString('en-IN')}</td><th className="py-3 font-medium text-slate-700 dark:text-slate-200">{transaction.category}</th><td className="py-3 capitalize text-slate-500 dark:text-slate-400">{transaction.type}</td><td className={`py-3 text-right font-semibold ${transaction.type === 'income' ? 'text-emerald-600' : 'text-rose-600'}`}>{money(transaction.amount)}</td></tr>)}</tbody>
          </table>}
        </section>
      </>}
    </div>
  );
}
