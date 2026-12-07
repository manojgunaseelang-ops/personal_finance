import { useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api';

export default function Auth({ onAuth, theme, onToggleTheme }) {
  const [isLogin, setIsLogin] = useState(true);
  const [form, setForm] = useState({ name: '', email: '', password: '', pin: '', confirmPin: '' });
  const [error, setError] = useState('');

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    try {
      if (isLogin && (!form.email.trim() || !form.password || !form.pin)) {
        setError('Username/email, password, and security PIN are required.');
        return;
      }
      if (!isLogin && form.pin !== form.confirmPin) {
        setError('Security PIN entries do not match.');
        return;
      }
      const payload = isLogin
        ? { username: form.email.trim(), password: form.password, pin: form.pin }
        : { name: form.name, email: form.email, password: form.password, pin: form.pin };
      const { data } = await api.post(`/auth/${isLogin ? 'login' : 'register'}`, payload);
      onAuth(data);
    } catch (err) {
      const message = err.response?.data?.message;
      if (message) {
        setError(message);
      } else if (!err.response || err.response.status >= 500) {
        setError('The login service is unavailable. Check that the backend is running and MongoDB Atlas allows this IP address.');
      } else {
        setError('Something went wrong. Check your details and try again.');
      }
    }
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-gradient-to-br from-indigo-50 via-white to-emerald-50 px-4 py-10 dark:from-slate-950 dark:via-slate-900 dark:to-slate-950">
      <button
        type="button"
        onClick={onToggleTheme}
        className="theme-toggle absolute right-4 top-4 md:right-8 md:top-8"
        aria-label="Toggle dark mode"
      >
        {theme === 'dark' ? '☀️' : '🌙'}
      </button>

      <div className="absolute -left-20 top-10 h-52 w-52 rounded-full bg-indigo-300/30 blur-3xl dark:bg-indigo-500/10" />
      <div className="absolute bottom-0 right-0 h-64 w-64 rounded-full bg-emerald-300/30 blur-3xl dark:bg-emerald-500/10" />

      <form onSubmit={submit} className="card relative z-10 w-full max-w-md space-y-5 p-7 md:p-8">
        <div className="space-y-2 text-center">
          <img className="mx-auto mb-2 h-16 w-16" src="/finance-logo.svg" alt="Finance Tracker logo" />
          <h1 className="text-3xl font-bold tracking-tight text-slate-800 dark:text-white">{isLogin ? 'Welcome back' : 'Create account'}</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">Keep your money in sync and stress-free.</p>
        </div>

        {isLogin ? <input className="input" autoComplete="username" placeholder="Username, email, or phone" value={form.email} onChange={set('email')} required /> : <input className="input" autoComplete="name" placeholder="Name" value={form.name} onChange={set('name')} required />}
        {!isLogin && <input className="input" type="email" autoComplete="email" placeholder="Email" value={form.email} onChange={set('email')} required />}
        <input className="input" type="password" autoComplete={isLogin ? 'current-password' : 'new-password'} placeholder="Password" value={form.password} onChange={set('password')} required />
        {isLogin && <div className="-mt-3 text-right"><Link className="text-sm font-semibold text-indigo-600 hover:text-indigo-500 dark:text-indigo-400" to="/forgot-password">Forgot password?</Link></div>}
        <input className="input" type="password" inputMode="numeric" autoComplete="off" pattern="[0-9]{4,8}" minLength="4" maxLength="8" placeholder="Security PIN (4–8 digits)" value={form.pin} onChange={set('pin')} required />
        {!isLogin && <>
          <input className="input" type="password" inputMode="numeric" autoComplete="off" pattern="[0-9]{4,8}" minLength="4" maxLength="8" placeholder="Confirm security PIN" value={form.confirmPin} onChange={set('confirmPin')} required />
          <p className="text-xs text-slate-500 dark:text-slate-400">Existing accounts without a PIN will set it on their first successful login.</p>
        </>}

        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

        <button className="btn w-full !rounded-xl !py-3 text-base font-semibold" type="submit">{isLogin ? 'Login securely' : 'Register'}</button>
        <p className="text-center text-sm text-slate-500 dark:text-slate-400">
          {isLogin ? 'No account?' : 'Already registered?'}{' '}
          <button type="button" className="font-semibold text-indigo-600 transition hover:text-indigo-500 dark:text-indigo-400" onClick={() => setIsLogin(!isLogin)}>
            {isLogin ? 'Sign up' : 'Login'}
          </button>
        </p>
      </form>
    </div>
  );
}
