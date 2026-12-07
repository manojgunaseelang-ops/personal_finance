import { useEffect, useState } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import api from './api';
import Auth from './pages/Auth.jsx';
import Dashboard from './pages/Dashboard.jsx';
import PasswordRecovery from './pages/PasswordRecovery.jsx';

export default function App() {
  const location = useLocation();
  const [user, setUser] = useState(() => JSON.parse(localStorage.getItem('user') || 'null'));
  const [securityReady, setSecurityReady] = useState(() => !JSON.parse(localStorage.getItem('user') || 'null'));
  const [locked, setLocked] = useState(false);
  const [pin, setPin] = useState('');
  const [lockError, setLockError] = useState('');
  const [theme, setTheme] = useState(() => {
    const savedTheme = localStorage.getItem('theme');
    if (savedTheme) return savedTheme;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    localStorage.setItem('theme', theme);
  }, [theme]);

  useEffect(() => {
    if (!user) {
      setSecurityReady(true);
      setLocked(false);
      return undefined;
    }
    let active = true;
    setSecurityReady(false);
    api.get('/auth/security')
      .then(({ data }) => {
        if (active) setLocked(data.pinEnabled && sessionStorage.getItem('financeUnlocked') !== 'yes');
      })
      .catch(() => { if (active) setLocked(false); })
      .finally(() => { if (active) setSecurityReady(true); });
    return () => { active = false; };
  }, [user?.id]);

  const login = (data) => {
    localStorage.setItem('token', data.token);
    localStorage.setItem('user', JSON.stringify(data.user));
    sessionStorage.setItem('financeUnlocked', 'yes');
    setUser(data.user);
  };

  const logout = () => {
    localStorage.clear();
    sessionStorage.removeItem('financeUnlocked');
    setUser(null);
  };

  const lockApp = () => {
    sessionStorage.removeItem('financeUnlocked');
    setPin('');
    setLockError('');
    setLocked(true);
  };

  const unlockApp = async (event) => {
    event.preventDefault();
    setLockError('');
    try {
      await api.post('/auth/unlock', { pin });
      sessionStorage.setItem('financeUnlocked', 'yes');
      setPin('');
      setLocked(false);
    } catch (error) {
      setLockError(error.response?.data?.message || 'Could not unlock.');
    }
  };

  const toggleTheme = () => setTheme((current) => (current === 'dark' ? 'light' : 'dark'));

  if (user && !securityReady) return <div className="flex min-h-screen items-center justify-center text-slate-500">Checking app security…</div>;
  if (user && locked) return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4 dark:bg-slate-950">
      <form onSubmit={unlockApp} className="card w-full max-w-sm space-y-4 p-6">
        <h1 className="text-2xl font-bold text-slate-800 dark:text-white">Finance Tracker locked</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">Enter your PIN to view your financial data.</p>
        <input className="input" type="password" inputMode="numeric" autoComplete="current-password" value={pin} onChange={(event) => setPin(event.target.value)} required autoFocus />
        {lockError && <p role="alert" className="text-sm text-rose-600">{lockError}</p>}
        <button className="btn w-full">Unlock</button>
        <button type="button" className="soft-button w-full" onClick={logout}>Log out</button>
      </form>
    </div>
  );

  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/" /> : <Auth onAuth={login} theme={theme} onToggleTheme={toggleTheme} />} />
      <Route path="/forgot-password" element={user ? <Navigate to="/" /> : <PasswordRecovery theme={theme} onToggleTheme={toggleTheme} />} />
      <Route path="/*" element={user ? <Dashboard user={user} onLogout={logout} onLock={lockApp} theme={theme} onToggleTheme={toggleTheme} /> : <Navigate to="/login" />} />
    </Routes>
  );
}
