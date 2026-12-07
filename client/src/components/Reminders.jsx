import { useState } from 'react';
import api from '../api';

const kinds = [
  ['electricity', 'Electricity'], ['water', 'Water'], ['gas', 'Gas'], ['mobile', 'Mobile recharge'],
  ['dth', 'DTH recharge'], ['broadband', 'Broadband'], ['emi', 'EMI'], ['rent', 'Rent'],
  ['subscription', 'Subscription'], ['other', 'Other'],
];

const localDateTimeInput = (date) => {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
};

export default function Reminders({ reminders, onChange, onComplete, onNotify, notificationPermission, notificationMessage, dueReminders, voiceEnabled, voiceSupported, onToggleVoice, onSpeak, pushEnabled, pushStatus, onEnablePush }) {
  const [form, setForm] = useState({ title: '', kind: 'electricity', amount: '', dueDate: localDateTimeInput(new Date()), repeat: 'monthly', notes: '' });
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  const createReminder = async (event) => {
    event.preventDefault();
    setError('');
    setMessage('');
    try {
      await api.post('/transactions/reminders', { ...form, dueDate: new Date(form.dueDate).toISOString(), amount: Number(form.amount || 0) });
      setForm((current) => ({ ...current, title: '', amount: '', notes: '' }));
      setMessage('Reminder saved.');
      await onChange();
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not save reminder.');
    }
  };

  const complete = async (id) => {
    try {
      await api.patch(`/transactions/reminders/${id}/complete`);
      onComplete(id);
      await onChange();
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not update reminder.');
    }
  };

  const remove = async (id) => {
    if (!window.confirm('Delete this reminder?')) return;
    setError('');
    setMessage('');
    try {
      await api.delete(`/transactions/reminders/${id}`);
      setMessage('Reminder deleted.');
      await onChange();
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not delete reminder.');
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(18rem,0.85fr)_minmax(0,1.4fr)]">
      <form onSubmit={createReminder} className="card space-y-3 p-5">
        <h2 className="text-xl font-semibold text-slate-800 dark:text-white">Add a reminder</h2>
        <label className="block text-sm font-medium text-slate-600 dark:text-slate-300">What is it for?<input className="input mt-1" placeholder="Electricity bill, phone recharge…" value={form.title} onChange={set('title')} required /></label>
        <label className="block text-sm font-medium text-slate-600 dark:text-slate-300">Type<select className="input mt-1" value={form.kind} onChange={set('kind')}>{kinds.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-sm font-medium text-slate-600 dark:text-slate-300">Amount<input className="input mt-1" type="number" min="0" step="0.01" placeholder="Optional" value={form.amount} onChange={set('amount')} /></label>
          <label className="text-sm font-medium text-slate-600 dark:text-slate-300">Due date and time<input className="input mt-1" type="datetime-local" value={form.dueDate} onChange={set('dueDate')} required /></label>
        </div>
        <label className="block text-sm font-medium text-slate-600 dark:text-slate-300">Repeat<select className="input mt-1" value={form.repeat} onChange={set('repeat')}><option value="none">Does not repeat</option><option value="monthly">Monthly</option><option value="yearly">Yearly</option></select></label>
        <label className="block text-sm font-medium text-slate-600 dark:text-slate-300">Note<input className="input mt-1" placeholder="Account or provider details" value={form.notes} onChange={set('notes')} /></label>
        {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
        {message && <p role="status" className="text-sm text-emerald-600">{message}</p>}
        <button className="btn w-full">Save reminder</button>
      </form>

      <section className="card p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-xl font-semibold text-slate-800 dark:text-white">Upcoming</h2><span className="text-sm text-slate-500 dark:text-slate-400">{reminders.length} active</span></div><div className="flex flex-wrap gap-2"><button type="button" className="soft-button" onClick={onToggleVoice} disabled={!voiceSupported}>{voiceEnabled ? 'Disable voice' : 'Enable voice'}</button><button type="button" className="soft-button" onClick={onEnablePush} disabled={pushEnabled}>{pushEnabled ? 'Background alerts on' : 'Enable background alerts'}</button><button type="button" className="soft-button" onClick={onNotify}>{notificationPermission === 'granted' ? 'Check notifications' : 'Enable notifications'}</button></div></div>
        {pushStatus && <p role="status" className="mb-3 text-sm text-slate-600 dark:text-slate-300">{pushStatus}</p>}
        {!voiceSupported && <p className="mb-3 text-sm text-amber-700 dark:text-amber-300">Voice assistance is not supported by this browser.</p>}
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/30">
          <p className="font-medium text-amber-900 dark:text-amber-200">Reminder messages</p>
          {dueReminders.length === 0 ? <p className="mt-1 text-sm text-amber-800 dark:text-amber-300">No reminders due within the next 7 days.</p> : <ul className="mt-2 space-y-2">{dueReminders.map((reminder) => {
            const dueAt = new Date(reminder.dueDate);
            const minutesUntil = Math.ceil((dueAt.getTime() - Date.now()) / 60000);
            const days = Math.ceil(minutesUntil / 1440);
            const status = minutesUntil < 0 ? 'Overdue' : minutesUntil === 0 ? 'Due now' : minutesUntil < 60 ? `Due in ${minutesUntil} min` : days === 0 ? `Due today at ${dueAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : `Due in ${days} day${days === 1 ? '' : 's'}`;
            return <li key={reminder._id} className="text-sm text-amber-900 dark:text-amber-200"><span className="font-semibold">{reminder.title}</span> · {status}{reminder.amount ? ` · ₹${Number(reminder.amount).toLocaleString('en-IN')}` : ''}{reminder.notes ? <span className="block text-xs text-amber-800 dark:text-amber-300">{reminder.notes}</span> : null}</li>;
          })}</ul>}
          {notificationMessage && <p role="status" className="mt-2 text-xs text-amber-800 dark:text-amber-300">{notificationMessage}</p>}
          {notificationPermission === 'denied' && <p className="mt-2 text-xs text-amber-800 dark:text-amber-300">Browser notifications are blocked in site settings. In-app reminder messages remain available here.</p>}
        </div>
        {reminders.length === 0 ? <p className="py-8 text-sm text-slate-500 dark:text-slate-400">No reminders yet.</p> : <ul className="divide-y divide-slate-200 dark:divide-slate-700">{reminders.map((reminder) => {
          const dueAt = new Date(reminder.dueDate);
          const overdue = dueAt.getTime() < Date.now();
          return <li key={reminder._id} className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div className="min-w-0"><p className="font-semibold text-slate-800 dark:text-slate-100">{reminder.title}</p><p className="mt-1 text-sm capitalize text-slate-500 dark:text-slate-400">{reminder.kind.replace('-', ' ')} · due {dueAt.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}{reminder.repeat !== 'none' ? ` · ${reminder.repeat}` : ''}</p>{reminder.notes && <p className="mt-1 text-xs text-slate-500">{reminder.notes}</p>}</div>
            <div className="flex items-center gap-3"><span className={`text-sm font-semibold ${overdue ? 'text-rose-600' : 'text-slate-700 dark:text-slate-200'}`}>{reminder.amount ? `₹${Number(reminder.amount).toLocaleString('en-IN')}` : 'Amount not set'}</span><button type="button" aria-label={`Speak reminder: ${reminder.title}`} className="soft-button !px-3 !py-1.5" onClick={() => onSpeak(reminder)} disabled={!voiceSupported}>Speak</button><button type="button" aria-label={`${reminder.repeat === 'none' ? 'Mark done' : 'Mark paid'}: ${reminder.title}`} className="soft-button !px-3 !py-1.5" onClick={() => complete(reminder._id)}>{reminder.repeat === 'none' ? 'Done' : 'Paid'}</button><button type="button" aria-label={`Delete ${reminder.title}`} className="px-1 text-slate-400 hover:text-rose-600" onClick={() => remove(reminder._id)}>✕</button></div>
          </li>;
        })}</ul>}
      </section>
    </div>
  );
}