import { useState } from 'react';
import api from '../api';

export default function SecuritySettings({ onLock }) {
  const [pin, setPin] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [showResetWarning, setShowResetWarning] = useState(false);
  const [resetConfirmation, setResetConfirmation] = useState('');
  const [resetting, setResetting] = useState(false);

  const savePin = async (event) => {
    event.preventDefault();
    setError('');
    setNotice('');
    if (pin !== confirmation) return setError('The PIN entries do not match.');
    try {
      await api.post('/auth/pin', { pin });
      setPin('');
      setConfirmation('');
      setNotice('PIN lock is enabled.');
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not save PIN.');
    }
  };

  const resetFinancialData = async () => {
    setError('');
    setResetting(true);
    try {
      const { data } = await api.delete('/transactions/reset');
      setNotice(data.message);
      setResetConfirmation('');
      setShowResetWarning(false);
      await onReset();
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not reset financial data.');
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <form onSubmit={savePin} className="card space-y-4 p-5">
        <h2 className="text-xl font-semibold text-slate-800 dark:text-white">PIN lock</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">Set or replace a 4 to 8 digit PIN. It is hashed on the server and used to unlock this browser session.</p>
        <input className="input" type="password" inputMode="numeric" autoComplete="new-password" pattern="[0-9]{4,8}" minLength="4" maxLength="8" placeholder="New PIN" value={pin} onChange={(event) => setPin(event.target.value)} required />
        <input className="input" type="password" inputMode="numeric" autoComplete="new-password" pattern="[0-9]{4,8}" minLength="4" maxLength="8" placeholder="Confirm PIN" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} required />
        {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
        {notice && <p role="status" className="text-sm text-emerald-600">{notice}</p>}
        <button className="btn">Save PIN</button>
      </form>
      <section className="card flex flex-col items-start justify-between gap-5 p-5">
        <div>
          <h2 className="text-xl font-semibold text-slate-800 dark:text-white">Lock now</h2>
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">Lock this app and require your PIN before financial data is shown again.</p>
        </div>
        <button className="soft-button" onClick={onLock}>Lock finance tracker</button>
      </section>
      <section className="card flex flex-col items-start justify-between gap-5 border border-rose-200 p-5 dark:border-rose-900">
        <div>
          <h2 className="text-xl font-semibold text-rose-700 dark:text-rose-300">Reset financial data</h2>
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">Erase your transactions, budgets, goals, recurring items, reminders, monthly income targets, notifications, and push subscriptions. Your login account and PIN will remain.</p>
        </div>
        <button type="button" className="soft-button border-rose-300 text-rose-700 hover:border-rose-400 hover:bg-rose-50 dark:border-rose-800 dark:text-rose-300 dark:hover:bg-rose-950/40" onClick={() => { setError(''); setResetConfirmation(''); setShowResetWarning(true); }}>Reset all financial data</button>
      </section>
      {showResetWarning && <div className="warning-backdrop fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
        <section role="alertdialog" aria-modal="true" aria-labelledby="reset-warning-title" aria-describedby="reset-warning-description" className="warning-panel w-full max-w-lg rounded-2xl border border-rose-300 bg-white p-6 shadow-2xl dark:border-rose-800 dark:bg-slate-900">
          <div className="flex items-start gap-4">
            <span aria-hidden="true" className="warning-symbol flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-rose-100 text-2xl font-bold text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">!</span>
            <div>
              <h2 id="reset-warning-title" className="text-xl font-bold text-rose-700 dark:text-rose-300">Permanently erase financial data?</h2>
              <p id="reset-warning-description" className="mt-2 text-sm text-slate-600 dark:text-slate-300">This cannot be undone. Your account and PIN remain, but your financial records, reminders, notifications, and push subscriptions will be deleted. Transfer records in other users’ accounts are not changed.</p>
            </div>
          </div>
          <label className="mt-5 block text-sm font-medium text-slate-700 dark:text-slate-200">Type RESET to confirm
            <input className="input mt-2" autoComplete="off" value={resetConfirmation} onChange={(event) => setResetConfirmation(event.target.value)} />
          </label>
          {error && <p role="alert" className="mt-3 text-sm text-rose-600">{error}</p>}
          <div className="mt-6 flex justify-end gap-2">
            <button type="button" className="soft-button" onClick={() => { setShowResetWarning(false); setResetConfirmation(''); }} disabled={resetting}>Cancel</button>
            <button type="button" className="btn !rounded-lg !bg-none !bg-rose-600" onClick={resetFinancialData} disabled={resetConfirmation !== 'RESET' || resetting}>{resetting ? 'Resetting…' : 'Erase all data'}</button>
          </div>
        </section>
      </div>}
    </div>
  );
}