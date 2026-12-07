import { useState } from 'react';
import api from '../api';

const categories = ['Food', 'Travel', 'Rent', 'Shopping', 'Bills', 'Health', 'Education', 'Entertainment', 'Other'];

export default function PlanningForms({ section, month, onSaved }) {
  const [form, setForm] = useState({ category: 'Food', limit: '', name: '', target: '', saved: '', deadline: '' });
  const [message, setMessage] = useState('');
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  const submit = async (event) => {
    event.preventDefault();
    setMessage('');
    try {
      if (section === 'budgets') {
        await api.post('/transactions/budgets', { category: form.category, limit: Number(form.limit), month });
      } else {
        await api.post('/transactions/goals', {
          name: form.name,
          target: Number(form.target),
          saved: Number(form.saved || 0),
          deadline: form.deadline || undefined,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        });
      }
      setMessage(section === 'goals' ? 'Goal saved. No money is deducted automatically.' : 'Saved.');
      await onSaved();
    } catch (error) {
      setMessage(error.response?.data?.message || 'Could not save this item.');
    }
  };

  return (
    <form onSubmit={submit} className="card grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-4">
      {section === 'budgets' && <>
        <label className="text-sm font-medium text-slate-600 dark:text-slate-300">Category<select className="input mt-1" value={form.category} onChange={set('category')}>{categories.map((category) => <option key={category}>{category}</option>)}</select></label>
        <label className="text-sm font-medium text-slate-600 dark:text-slate-300">Monthly limit<input className="input mt-1" type="number" min="1" step="0.01" value={form.limit} onChange={set('limit')} required /></label>
      </>}
      {section === 'goals' && <>
        <label className="text-sm font-medium text-slate-600 dark:text-slate-300">Goal name<input className="input mt-1" value={form.name} onChange={set('name')} placeholder="New laptop" required /></label>
        <label className="text-sm font-medium text-slate-600 dark:text-slate-300">Target amount<input className="input mt-1" type="number" min="1" step="0.01" value={form.target} onChange={set('target')} required /></label>
        <label className="text-sm font-medium text-slate-600 dark:text-slate-300">Already saved<input className="input mt-1" type="number" min="0" step="0.01" value={form.saved} onChange={set('saved')} /></label>
        <label className="text-sm font-medium text-slate-600 dark:text-slate-300">Target date<input className="input mt-1" type="date" value={form.deadline} onChange={set('deadline')} /><span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">Monthly reminders use your device time zone.</span></label>
      </>}
      <div className="flex items-end gap-3">
        <button className="btn whitespace-nowrap">{section === 'budgets' ? 'Save budget' : 'Add goal'}</button>
        {message && <p role="status" className="text-sm text-slate-600 dark:text-slate-300">{message}</p>}
      </div>
    </form>
  );
}