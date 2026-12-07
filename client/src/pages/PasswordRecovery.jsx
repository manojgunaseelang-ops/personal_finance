import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import api from '../api';

export default function PasswordRecovery({ theme, onToggleTheme }) {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [complete, setComplete] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    setMessage('');
    try {
      if (token) {
        if (password !== confirmation) {
          setError('The passwords do not match.');
          return;
        }
        const { data } = await api.post('/auth/reset-password', { token, email: email.trim(), password });
        setMessage(data.message);
        setComplete(true);
      } else {
        const { data } = await api.post('/auth/forgot-password', { email });
        setMessage(data.message);
      }
    } catch (requestError) {
      const responseMessage = requestError.response?.data?.message;
      if (responseMessage) setError(responseMessage);
      else if (requestError.code === 'ERR_NETWORK') setError('Cannot reach the reset service. Check the app connection and try again.');
      else setError('Could not process this request.');
    }
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-gradient-to-br from-indigo-50 via-white to-emerald-50 px-4 py-10 dark:from-slate-950 dark:via-slate-900 dark:to-slate-950">
      <button type="button" onClick={onToggleTheme} className="theme-toggle absolute right-4 top-4 md:right-8 md:top-8" aria-label="Toggle dark mode">
        {theme === 'dark' ? '☀️' : '🌙'}
      </button>
      <form onSubmit={submit} className="card relative z-10 w-full max-w-md space-y-5 p-7 md:p-8">
        <div className="space-y-2 text-center">
          <img className="mx-auto mb-2 h-16 w-16" src="/finance-logo.svg" alt="Finance Tracker logo" />
          <h1 className="text-3xl font-bold tracking-tight text-slate-800 dark:text-white">{token ? 'Choose a new password' : 'Forgot your password?'}</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">{token ? 'Enter the email that received this link. The link is valid for 15 minutes.' : 'Enter your account email and we will send a reset link if it matches an account.'}</p>
        </div>

        {!token && !message && <input className="input" type="email" autoComplete="email" placeholder="Email address" value={email} onChange={(event) => setEmail(event.target.value)} required />}
        {token && !complete && <>
          <input className="input" type="email" autoComplete="email" placeholder="Email address" value={email} onChange={(event) => setEmail(event.target.value)} required />
          <input className="input" type="password" autoComplete="new-password" minLength="8" maxLength="128" placeholder="New password" value={password} onChange={(event) => setPassword(event.target.value)} required />
          <input className="input" type="password" autoComplete="new-password" minLength="8" maxLength="128" placeholder="Confirm new password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} required />
        </>}

        {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
        {message && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">{message}</p>}
        {((!token && !message) || (token && !complete)) && <button className="btn w-full !rounded-xl !py-3 text-base font-semibold">{token ? 'Reset password' : 'Send reset link'}</button>}
        <p className="text-center text-sm text-slate-500 dark:text-slate-400"><Link className="font-semibold text-indigo-600 hover:text-indigo-500 dark:text-indigo-400" to="/login">Back to login</Link></p>
      </form>
    </div>
  );
}