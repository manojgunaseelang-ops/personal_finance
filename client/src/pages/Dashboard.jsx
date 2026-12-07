import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import api, { downloadPdf } from '../api';
import Charts from '../components/Charts.jsx';
import TransactionForm from '../components/TransactionForm.jsx';
import TransactionList from '../components/TransactionList.jsx';
import PlanningForms from '../components/PlanningForms.jsx';
import SmsImport from '../components/SmsImport.jsx';
import SecuritySettings from '../components/SecuritySettings.jsx';
import Reports from '../components/Reports.jsx';
import Reminders from '../components/Reminders.jsx';
import ForecastCard from '../components/ForecastCard.jsx';

const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');

const goalMonthlyPlan = (goal, monthlyIncome, clock) => {
  if (!goal.deadline) return null;
  const now = new Date(clock);
  const firstReminderMonth = new Date(now.getFullYear(), now.getMonth() + (now.getDate() <= 3 ? 0 : 1), 1);
  const deadline = new Date(goal.deadline);
  const remainingMonths = (deadline.getUTCFullYear() - firstReminderMonth.getFullYear()) * 12
    + deadline.getUTCMonth() - firstReminderMonth.getMonth() + 1;
  if (remainingMonths <= 0) return null;
  const monthlyTarget = Math.max(0, Number(goal.target || 0) - Number(goal.saved || 0)) / remainingMonths;
  return {
    monthlyTarget,
    incomeShare: Number(monthlyIncome) > 0 ? (monthlyTarget / Number(monthlyIncome)) * 100 : null,
  };
};

export default function Dashboard({ user, onLogout, onLock, theme, onToggleTheme }) {
  const location = useLocation();
  const activePage = location.pathname;
  const [summary, setSummary] = useState(null);
  const [monthlyIncome, setMonthlyIncome] = useState({ amount: 0, configured: false });
  const [incomeDraft, setIncomeDraft] = useState('');
  const [editingIncome, setEditingIncome] = useState(false);
  const [incomeStatus, setIncomeStatus] = useState('');
  const [list, setList] = useState([]);
  const [notifications, setNotifications] = useState(user?.notifications || []);
  const [reminders, setReminders] = useState([]);
  const [insights, setInsights] = useState({ budgets: [], goals: [], recurring: [], alerts: [], anomalies: [] });
  const [dismissedAnomalies, setDismissedAnomalies] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('dismissed-anomalies') || '[]');
    } catch {
      return [];
    }
  });

  const dismissAnomaly = (id) => {
    setDismissedAnomalies((prev) => {
      const next = [...prev, id];
      try { localStorage.setItem('dismissed-anomalies', JSON.stringify(next)); } catch {}
      return next;
    });
  };
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const networkTimeOffset = useRef(0);
  const [transferForm, setTransferForm] = useState({ email: '', amount: '', note: '' });
  const [transferStatus, setTransferStatus] = useState('');
  const [reminderMessage, setReminderMessage] = useState('');
  const [notificationPermission, setNotificationPermission] = useState(() => ('Notification' in window ? Notification.permission : 'unsupported'));
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushStatus, setPushStatus] = useState('');
  const [voiceEnabled, setVoiceEnabled] = useState(() => localStorage.getItem('finance-voice-reminders') === 'enabled');
  const reminderNotifications = useRef(new Map());
  const [clock, setClock] = useState(() => Date.now());
  const [timeSource, setTimeSource] = useState('Device time');
  const [warningPopup, setWarningPopup] = useState([]);
  const warningKey = useRef('');

  const playWarningSound = useCallback(() => {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;

    try {
      const audioContext = new AudioContextClass();
      const playTone = () => {
        const oscillator = audioContext.createOscillator();
        const volume = audioContext.createGain();
        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(880, audioContext.currentTime);
        oscillator.frequency.setValueAtTime(660, audioContext.currentTime + 0.18);
        volume.gain.setValueAtTime(0.0001, audioContext.currentTime);
        volume.gain.exponentialRampToValueAtTime(0.12, audioContext.currentTime + 0.03);
        volume.gain.exponentialRampToValueAtTime(0.0001, audioContext.currentTime + 0.42);
        oscillator.connect(volume);
        volume.connect(audioContext.destination);
        oscillator.start();
        oscillator.stop(audioContext.currentTime + 0.43);
        oscillator.onended = () => audioContext.close();
      };
      if (audioContext.state === 'suspended') audioContext.resume().then(playTone).catch(() => audioContext.close());
      else playTone();
    } catch {
      // Audio may be unavailable or blocked by the browser.
    }
  }, []);

  useEffect(() => {
    const alerts = insights.alerts || [];
    if (!alerts.length) {
      warningKey.current = '';
      return;
    }
    const key = alerts.map((alert) => `${alert.type}:${alert.message}`).join('|');
    if (key === warningKey.current) return;
    warningKey.current = key;
    setWarningPopup(alerts);
    playWarningSound();
  }, [insights.alerts, playWarningSound]);

  const load = useCallback(async () => {
    await api.post('/transactions/recurring/process-due');
    const [s, l, i, r] = await Promise.all([
      api.get('/transactions/summary'),
      api.get('/transactions'),
      api.get('/transactions/insights'),
      api.get('/transactions/reminders'),
    ]);
    setSummary(s.data);
    setList(l.data);
    setInsights(i.data);
    setReminders(r.data);
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    let active = true;
    api.get('/auth/push/status')
      .then(({ data }) => { if (active) setPushEnabled(data.subscribed && data.configured); })
      .catch(() => { if (active) setPushEnabled(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    const synchronizeTime = async () => {
      const requestStartedAt = Date.now();
      try {
        const { data } = await api.get('/time');
        const responseReceivedAt = Date.now();
        const serverTimestamp = Number(data.timestamp);
        if (!Number.isFinite(serverTimestamp)) return;
        networkTimeOffset.current = serverTimestamp - (requestStartedAt + responseReceivedAt) / 2;
        const synchronizedNow = responseReceivedAt + networkTimeOffset.current;
        if (active) {
          setClock(synchronizedNow);
          setTimeSource('Network time');
          setMonth(new Date(synchronizedNow).toISOString().slice(0, 7));
        }
      } catch {
        if (active) setTimeSource('Device time');
      }
    };

    synchronizeTime();
    const clockTimer = window.setInterval(() => setClock(Date.now() + networkTimeOffset.current), 15000);
    const syncTimer = window.setInterval(synchronizeTime, 60000);
    return () => {
      active = false;
      window.clearInterval(clockTimer);
      window.clearInterval(syncTimer);
    };
  }, []);

  useEffect(() => {
    let active = true;
    api.get(`/transactions/monthly-income?month=${month}`)
      .then(({ data }) => {
        if (!active) return;
        setMonthlyIncome(data);
        setIncomeDraft(String(data.amount));
        setEditingIncome(false);
        setIncomeStatus('');
      })
      .catch((error) => {
        if (active) setIncomeStatus(error.response?.data?.message || 'Could not load monthly income.');
      });
    return () => { active = false; };
  }, [month]);

  const saveMonthlyIncome = async (event) => {
    event.preventDefault();
    setIncomeStatus('');
    try {
      const { data } = await api.put('/transactions/monthly-income', { month, amount: Number(incomeDraft) });
      setMonthlyIncome(data);
      setIncomeDraft(String(data.amount));
      setEditingIncome(false);
      setIncomeStatus(`Monthly income saved for ${month}.`);
      await load();
    } catch (error) {
      setIncomeStatus(error.response?.data?.message || 'Could not save monthly income.');
    }
  };

  const handleDataReset = useCallback(async () => {
    setSummary(null);
    setMonthlyIncome({ amount: 0, configured: false });
    setIncomeDraft('0');
    setList([]);
    setNotifications([]);
    setReminders([]);
    setInsights({ budgets: [], goals: [], recurring: [], alerts: [] });
    setReminderMessage('');
    reminderNotifications.current.forEach((notification) => notification.close());
    reminderNotifications.current.clear();
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistration('/service-worker.js')
        .then((registration) => registration?.getNotifications())
        .then((browserNotifications) => browserNotifications?.forEach((notification) => notification.close()))
        .catch(() => {});
    }
    const storedUser = JSON.parse(localStorage.getItem('user') || 'null');
    if (storedUser) localStorage.setItem('user', JSON.stringify({ ...storedUser, notifications: [] }));
    await load();
  }, [load]);

  const handleTransfer = async (e) => {
    e.preventDefault();
    setTransferStatus(null);

    try {
      const { data } = await api.post('/transactions/transfer', {
        toEmail: transferForm.email,
        amount: Number(transferForm.amount),
        note: transferForm.note,
      });
      setTransferForm({ email: '', amount: '', note: '' });
      setTransferStatus({ type: 'success', text: data.message });
      await load();
    } catch (err) {
      setTransferStatus({ type: 'error', text: err.response?.data?.message || 'Transfer failed' });
    }
  };

  const budgetCards = insights.budgets || [];
  const goalCards = insights.goals || [];
  const recurringItems = insights.recurring || [];
  const selectedMonthRecordedIncome = list
    .filter((transaction) => transaction.type === 'income' && new Date(transaction.date).toISOString().slice(0, 7) === month)
    .reduce((total, transaction) => total + Number(transaction.amount || 0), 0);
  const targetAlreadyIncluded = summary?.includesMonthlyIncomeTargets || summary?.monthly?.some((entry) => entry.month === month && Number(entry.income) === Number(monthlyIncome.amount));
  const incomeAdjustment = monthlyIncome.configured && !targetAlreadyIncluded
    ? Number(monthlyIncome.amount) - selectedMonthRecordedIncome
    : 0;
  const summaryForDisplay = summary ? {
    ...summary,
    income: Number(summary.income || 0) + incomeAdjustment,
    balance: Number(summary.balance || 0) + incomeAdjustment,
    savings: Number(summary.savings || 0) + incomeAdjustment,
  } : summary;
  const upcomingBills = useMemo(() => recurringItems.filter((item) => {
    const daysUntil = (new Date(item.nextDate).getTime() - clock) / 86400000;
    return item.type === 'expense' && daysUntil >= 0 && daysUntil <= 7;
  }), [clock, recurringItems]);
  const dueReminders = useMemo(() => reminders.filter((item) => {
    const daysUntil = (new Date(item.dueDate).getTime() - clock) / 86400000;
    return daysUntil <= 7;
  }), [clock, reminders]);
  const remindersDueNow = useMemo(() => reminders.filter((item) => new Date(item.dueDate).getTime() <= clock), [clock, reminders]);

  const speakReminder = useCallback((reminder, automatic = false) => {
    if (!('speechSynthesis' in window) || !('SpeechSynthesisUtterance' in window)) {
      setReminderMessage('Voice assistance is not supported by this browser.');
      return false;
    }
    const dueAt = new Date(reminder.dueDate);
    const dueKey = dueAt.toISOString();
    const spokenKey = `finance-reminder-spoken:${user.id}:${reminder._id}:${dueKey}`;
    if (automatic && localStorage.getItem(spokenKey)) return false;

    const details = [
      `Reminder: ${reminder.title}.`,
      `Type: ${String(reminder.kind || 'other').replaceAll('-', ' ')}.`,
      reminder.amount ? `Amount: ${Number(reminder.amount).toLocaleString('en-IN')} rupees.` : 'Amount is not set.',
      `Due ${dueAt.toLocaleString([], { dateStyle: 'full', timeStyle: 'short' })}.`,
      reminder.notes ? `Message: ${String(reminder.notes).slice(0, 240)}.` : '',
    ].filter(Boolean).join(' ');
    const utterance = new SpeechSynthesisUtterance(details);
    utterance.rate = 1;
    utterance.onend = () => setReminderMessage(`Voice reminder finished: ${reminder.title}.`);
    utterance.onerror = () => setReminderMessage(`Could not speak reminder: ${reminder.title}.`);
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
    if (automatic) localStorage.setItem(spokenKey, 'spoken');
    setReminderMessage(`Speaking reminder: ${reminder.title}.`);
    return true;
  }, [user.id]);

  const toggleVoiceReminders = useCallback(() => {
    if (!('speechSynthesis' in window) || !('SpeechSynthesisUtterance' in window)) {
      setReminderMessage('Voice assistance is not supported by this browser.');
      return;
    }
    const enabled = !voiceEnabled;
    localStorage.setItem('finance-voice-reminders', enabled ? 'enabled' : 'disabled');
    setVoiceEnabled(enabled);
    if (enabled) {
      const confirmation = new SpeechSynthesisUtterance('Voice reminders enabled. I will speak reminder details when they are due.');
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(confirmation);
      setReminderMessage('Voice assistance enabled. Due reminders will be spoken while the app is open.');
    } else {
      window.speechSynthesis.cancel();
      setReminderMessage('Voice assistance disabled.');
    }
  }, [voiceEnabled]);

  const enableBackgroundPush = useCallback(async () => {
    setPushStatus('');
    if (!window.isSecureContext) {
      setPushStatus('Background alerts require trusted HTTPS or localhost. Open the site at https://localhost:5173 and trust its local certificate.');
      return;
    }
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      setPushStatus('This browser does not support background push notifications.');
      return;
    }
    if (Notification.permission === 'denied') {
      setNotificationPermission('denied');
      setPushStatus(`Notifications are blocked for ${window.location.origin}. Allow them in this site's browser settings, then reload.`);
      return;
    }
    try {
      const { data: config } = await api.get('/auth/push/public-key');
      if (!config.configured || !config.publicKey) {
        setPushStatus('Background reminders need VAPID keys in server/.env and a running backend.');
        return;
      }
      let permission = Notification.permission;
      if (permission === 'default') permission = await Notification.requestPermission();
      setNotificationPermission(permission);
      if (permission !== 'granted') {
        setPushStatus(`Notifications are blocked for ${window.location.origin}. Allow them in this site's browser settings, then reload.`);
        return;
      }
      const registration = await navigator.serviceWorker.register('/service-worker.js');
      const decodeKey = (value) => {
        const padded = `${value}${'='.repeat((4 - (value.length % 4)) % 4)}`;
        const binary = atob(padded.replace(/-/g, '+').replace(/_/g, '/'));
        return Uint8Array.from(binary, (character) => character.charCodeAt(0));
      };
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: decodeKey(config.publicKey) });
      await api.post('/auth/push-subscription', subscription.toJSON());
      setPushEnabled(true);
      setPushStatus('Background alerts enabled. Keep the finance backend running for scheduled delivery.');
    } catch (error) {
      if (error.name === 'SecurityError') {
        setPushStatus('The browser rejected this site certificate or service worker. Trust the local HTTPS certificate, reload, and try again.');
      } else {
        setPushStatus(error.response?.data?.message || 'Could not enable background notifications. Check this site’s notification permission and try again.');
      }
    }
  }, []);

  useEffect(() => {
    if (!voiceEnabled) return;
    remindersDueNow.forEach((reminder) => speakReminder(reminder, true));
  }, [clock, remindersDueNow, speakReminder, voiceEnabled]);

  const sendUpcomingNotifications = useCallback(async (requestPermission = false) => {
    if (!('Notification' in window)) {
      setNotificationPermission('unsupported');
      setReminderMessage('This browser does not support desktop notifications. Upcoming bills remain listed here.');
      return;
    }
    let permission = Notification.permission;
    if (requestPermission && permission === 'default') permission = await Notification.requestPermission();
    setNotificationPermission(permission);
    if (permission !== 'granted') {
      setReminderMessage('Notifications were not enabled. Upcoming bills remain listed here.');
      return;
    }
    if (upcomingBills.length === 0 && remindersDueNow.length === 0) {
      setReminderMessage('Notifications enabled. Reminder alerts will appear at their due time while the app is open.');
      return;
    }
    const notifications = [
      ...upcomingBills.filter((bill) => new Date(bill.nextDate).getTime() <= clock).map((bill) => ({ id: bill._id, title: bill.title, date: bill.nextDate, amount: bill.amount, prefix: 'Upcoming payment' })),
      ...remindersDueNow.map((reminder) => ({ id: reminder._id, title: reminder.title, date: reminder.dueDate, amount: reminder.amount, prefix: 'Reminder' })),
    ];
    let sent = 0;
    for (const item of notifications) {
      const dueDate = new Date(item.date).toISOString().slice(0, 10);
      const key = `finance-reminder-notified:${user.id}:${item.id}:${dueDate}`;
      if (localStorage.getItem(key)) continue;
      const notification = new Notification(`${item.prefix}: ${item.title}`, {
        body: `${item.amount ? `₹${Number(item.amount).toLocaleString('en-IN')} · ` : ''}Due ${new Date(item.date).toLocaleDateString('en-IN')}`,
        tag: key,
      });
      if (item.prefix === 'Reminder') reminderNotifications.current.set(item.id, notification);
      localStorage.setItem(key, 'sent');
      sent += 1;
    }
    setReminderMessage(sent ? `${sent} due notification${sent === 1 ? '' : 's'} sent.` : 'No new reminders are due right now. Future alerts will appear at their due time while the app is open.');
  }, [clock, remindersDueNow, upcomingBills, user.id]);

  const clearReminderNotification = useCallback((id) => {
    reminderNotifications.current.get(id)?.close();
    reminderNotifications.current.delete(id);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistration('/service-worker.js').then((registration) => registration?.getNotifications()).then((notifications) => {
        notifications?.filter((notification) => typeof notification.tag === 'string' && notification.tag.startsWith(`finance-reminder-${id}-`)).forEach((notification) => notification.close());
      }).catch(() => {});
    }
    const keyPrefix = `finance-reminder-notified:${user.id}:${id}:`;
    Object.keys(localStorage).filter((key) => key.startsWith(keyPrefix)).forEach((key) => localStorage.removeItem(key));
    setReminderMessage('Reminder marked as paid. Its notification has been cleared.');
  }, [user.id]);

  useEffect(() => {
    if (notificationPermission === 'granted' && (remindersDueNow.length || upcomingBills.some((bill) => new Date(bill.nextDate).getTime() <= clock))) {
      sendUpcomingNotifications();
    }
  }, [clock, notificationPermission, remindersDueNow, sendUpcomingNotifications, upcomingBills]);

  const stats = [
    { label: 'Balance', value: summaryForDisplay?.balance, detail: 'Income after expenses', color: 'text-white', accent: 'bg-emerald-300', featured: true },
    { label: 'Income', value: summaryForDisplay?.income, detail: 'Money received', color: 'text-emerald-700 dark:text-emerald-400', accent: 'bg-emerald-500' },
    { label: 'Expenses', value: summaryForDisplay?.expense, detail: 'Money spent', color: 'text-rose-700 dark:text-rose-400', accent: 'bg-rose-500' },
    { label: 'Savings', value: summaryForDisplay?.savings, detail: 'Net saved', color: 'text-cyan-700 dark:text-cyan-400', accent: 'bg-cyan-500' },
  ];
  const transferHistory = list.filter((transaction) => (
    transaction.category === 'Transfer'
    || transaction.category === 'Transfer Received'
    || transaction.relatedUser
  ));
  const navigation = [
    { label: 'Overview', path: '/' },
    { label: 'Transfers', path: '/transfers' },
    { label: 'Budgets', path: '/budgets' },
    { label: 'Goals', path: '/goals' },
    { label: 'Analytics', path: '/analytics' },
    { label: 'Expense History', path: '/transactions' },
    { label: 'SMS Import', path: '/import' },
    { label: 'Reports', path: '/reports' },
    { label: 'Security', path: '/security' },
    { label: 'Reminders', path: '/reminders' },
  ];

  if (activePage === '/recurring') return <Navigate to="/" replace />;

  return (
    <div className="finance-background min-h-screen px-4 py-6 md:px-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="card flex flex-wrap items-center justify-between gap-3 rounded-3xl px-4 py-4 md:px-6">
          <div>
            <p className="text-sm uppercase tracking-[0.2em] text-slate-400 dark:text-slate-500">{navigation.find((item) => item.path === activePage)?.label || 'Overview'}</p>
            <h1 className="mt-1 text-2xl font-bold text-slate-800 dark:text-white">Hi, {user.name} 👋</h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={onToggleTheme} className="theme-toggle" aria-label="Toggle dark mode">
              {theme === 'dark' ? '☼' : '☾'}
            </button>
            <span className="hidden text-xs text-slate-500 dark:text-slate-400 sm:inline" title="Synchronized from the server's network time">{timeSource} · {new Date(clock).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
            <button className="btn" onClick={() => downloadPdf(`/transactions/report/pdf?month=${month}`, `statement-${month}.pdf`)}>
              Download statement
            </button>
            <button className="soft-button" onClick={onLogout}>Logout</button>
          </div>
        </header>

        <nav aria-label="Main navigation" className="card flex gap-2 overflow-x-auto !rounded-2xl !p-2">
          {navigation.map((item) => {
            const isActive = activePage === item.path;
            return (
              <Link
                key={item.path}
                to={item.path}
                aria-current={isActive ? 'page' : undefined}
                className={`whitespace-nowrap rounded-xl px-4 py-2 text-sm font-semibold transition ${isActive ? 'bg-indigo-600 text-white shadow-sm dark:bg-indigo-500' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        {(activePage === '/' || activePage === '/transfers') && notifications.length > 0 && (
          <section className="card rounded-3xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-700/60 dark:bg-amber-500/10">
            <div className="flex items-center gap-2 text-amber-700 dark:text-amber-300">
              <span className="text-lg">💬</span>
              <h2 className="font-semibold">Shared messages</h2>
            </div>
            <div className="mt-3 space-y-2">
              {notifications.slice(0, 3).map((n, i) => (
                <div key={`${n.sender}-${n.amount}-${i}`} className="rounded-2xl bg-white/80 px-3 py-2 text-sm text-slate-700 dark:bg-slate-900/40 dark:text-slate-200">
                  {n.message}
                </div>
              ))}
            </div>
          </section>
        )}

        {activePage === '/' && (insights.alerts || []).length > 0 && (
          <section className="card rounded-3xl border border-rose-200 bg-rose-50 p-4 dark:border-rose-700/50 dark:bg-rose-500/10">
            <h2 className="mb-2 font-semibold text-rose-700 dark:text-rose-300">Smart alerts</h2>
            <div className="space-y-2">
              {(insights.alerts || []).slice(0, 3).map((alert, idx) => (
                <div key={`${alert.type}-${idx}`} className="rounded-xl bg-white/70 px-3 py-2 text-sm text-slate-700 dark:bg-slate-900/40 dark:text-slate-200">
                  {alert.message}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* AI Anomaly Alerts Card */}
        {activePage === '/' && (insights.anomalies || []).filter((a) => !dismissedAnomalies.includes(a.id)).length > 0 && (
          <section className="card rounded-3xl border border-indigo-200 bg-gradient-to-r from-indigo-50/60 to-violet-50/60 p-4 dark:border-indigo-800/50 dark:bg-slate-900/90">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-100">
                <span>✨ AI Alerts</span>
                <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-xs font-semibold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                  {(insights.anomalies || []).filter((a) => !dismissedAnomalies.includes(a.id)).length} new
                </span>
              </h2>
            </div>
            <div className="space-y-2">
              {(insights.anomalies || [])
                .filter((a) => !dismissedAnomalies.includes(a.id))
                .map((alert) => {
                  const isCrit = alert.severity === 'critical';
                  const isWarn = alert.severity === 'warning';
                  const icon = isCrit ? '🚨' : isWarn ? '⚠️' : '💡';
                  const colorClass = isCrit
                    ? 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800/60 dark:bg-rose-950/30 dark:text-rose-200'
                    : isWarn
                    ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-200'
                    : 'border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-800/60 dark:bg-sky-950/30 dark:text-sky-200';

                  return (
                    <div
                      key={alert.id}
                      className={`flex items-start justify-between gap-3 rounded-2xl border p-3 text-sm transition ${colorClass}`}
                    >
                      <div className="flex items-start gap-2.5">
                        <span className="pt-0.5 text-base leading-none">{icon}</span>
                        <div>
                          <p className="font-semibold">{alert.title}</p>
                          <p className="mt-0.5 text-xs leading-relaxed opacity-90">{alert.message}</p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => dismissAnomaly(alert.id)}
                        className="rounded-lg p-1 text-xs opacity-60 transition hover:opacity-100"
                        title="Dismiss alert"
                      >
                        ✕
                      </button>
                    </div>
                  );
                })}
            </div>
          </section>
        )}

        {activePage === '/' && <section aria-label="Financial summary">
          <div className="mb-3 flex flex-wrap items-end justify-between gap-2 px-1">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">Your finances</p>
              <h2 className="mt-1 text-lg font-semibold text-slate-800 dark:text-white">A clear view of your money</h2>
            </div>
            <p className="text-sm text-slate-500 dark:text-slate-400">Updated {new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</p>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-5">
            {stats.map((stat, index) => (
              <article key={stat.label} className={`dashboard-stat-enter group relative min-h-32 overflow-hidden rounded-2xl border p-4 shadow-sm transition duration-300 hover:-translate-y-1 hover:shadow-lg sm:p-5 ${stat.featured ? 'col-span-2 border-emerald-900 bg-emerald-950 text-white shadow-emerald-950/15 dark:border-emerald-800 dark:bg-emerald-950' : 'border-slate-200/80 bg-white/90 dark:border-slate-700 dark:bg-slate-900/90'}`} style={{ animationDelay: `${index * 70}ms` }}>
                <div className="flex items-center justify-between gap-2">
                  <p className={`text-sm font-semibold ${stat.featured ? 'text-emerald-100' : 'text-slate-500 dark:text-slate-400'}`}>{stat.label}</p>
                  <span className={`h-2 w-2 rounded-full ${stat.accent}`} aria-hidden="true" />
                </div>
                <p className={`mt-4 break-words text-2xl font-bold tabular-nums sm:text-3xl ${stat.color}`}>{inr(stat.value)}</p>
                <p className={`mt-1 text-xs ${stat.featured ? 'text-emerald-200/80' : 'text-slate-400 dark:text-slate-500'}`}>{stat.detail}</p>
              </article>
            ))}
          </div>
        </section>}

        {activePage === '/' && <section className="card flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-slate-500 dark:text-slate-400">Monthly income target · {month}</p>
            {!editingIncome && <p className="mt-1 text-2xl font-bold text-emerald-700 dark:text-emerald-400">{monthlyIncome.configured ? inr(monthlyIncome.amount) : 'Not set'}</p>}
            {incomeStatus && <p role="status" className="mt-2 text-sm text-slate-500 dark:text-slate-400">{incomeStatus}</p>}
          </div>
          {editingIncome ? <form onSubmit={saveMonthlyIncome} className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="monthly-income-target">Monthly income amount</label>
            <input id="monthly-income-target" className="input !w-44" type="number" min="0" step="0.01" value={incomeDraft} onChange={(event) => setIncomeDraft(event.target.value)} required autoFocus />
            <button className="btn">Save</button>
            <button type="button" className="soft-button" onClick={() => { setIncomeDraft(String(monthlyIncome.amount)); setEditingIncome(false); }}>Cancel</button>
          </form> : <button type="button" className="soft-button" onClick={() => { setIncomeStatus(''); setEditingIncome(true); }}>{monthlyIncome.configured ? 'Change monthly income' : 'Set monthly income'}</button>}
        </section>}

        {activePage === '/' && <section className="card flex flex-wrap items-center justify-between gap-4 border border-cyan-200 dark:border-cyan-900">
          <div><p className="text-sm font-medium text-slate-500 dark:text-slate-400">Financial health</p><p className="mt-1 text-3xl font-bold text-cyan-700 dark:text-cyan-400">{summary?.financialHealthScore ?? 0}<span className="text-base font-medium"> / 100</span></p><p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Based on savings rate, spending ratio, and budget alerts.</p></div>
        </section>}

        {activePage === '/' && <ForecastCard />}

        {activePage === '/' && <section className="card space-y-3 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-semibold text-slate-800 dark:text-white">Reminder notifications</h2><p className="text-sm text-slate-500 dark:text-slate-400">All saved reminders are listed on Reminders. Alerts cover payments due within 7 days.</p></div><button type="button" className="soft-button" onClick={() => sendUpcomingNotifications(true)}>{notificationPermission === 'granted' ? 'Check notifications' : 'Enable browser alerts'}</button></div>
          {upcomingBills.length + dueReminders.length === 0 ? <p className="text-sm text-slate-500 dark:text-slate-400">No upcoming payments.</p> : <ul className="divide-y divide-slate-200 dark:divide-slate-700">{[...upcomingBills.map((bill) => ({ id: bill._id, title: bill.title, date: bill.nextDate, amount: bill.amount, note: bill.description })), ...dueReminders.map((reminder) => ({ id: reminder._id, title: reminder.title, date: reminder.dueDate, amount: reminder.amount, note: reminder.notes }))].map((item) => <li key={item.id} className="flex flex-wrap justify-between gap-3 py-2 text-sm"><span><span className="font-medium text-slate-700 dark:text-slate-200">{item.title} · {new Date(item.date).toLocaleDateString('en-IN')}</span>{item.note && <span className="block text-xs text-slate-500 dark:text-slate-400">{item.note}</span>}</span><span className="text-rose-600">{item.amount ? `₹${Number(item.amount).toLocaleString('en-IN')}` : 'Due'}</span></li>)}</ul>}
          {reminderMessage && <p role="status" className="text-sm text-slate-500 dark:text-slate-400">{reminderMessage}</p>}
        </section>}

        {activePage === '/transfers' && <section className="grid gap-6 lg:grid-cols-[1fr_2fr]">
          <form onSubmit={handleTransfer} className="card space-y-4 p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-700 dark:text-slate-100">Send money</h2>
              <span className="rounded-full bg-violet-100 px-2 py-1 text-xs font-medium text-violet-700 dark:bg-violet-500/10 dark:text-violet-300">Shared</span>
            </div>

            <input
              className="input"
              type="email"
              placeholder="Recipient email"
              value={transferForm.email}
              onChange={(e) => setTransferForm({ ...transferForm, email: e.target.value })}
              required
            />
            <input
              className="input"
              type="number"
              min="1"
              step="0.01"
              placeholder="Amount"
              value={transferForm.amount}
              onChange={(e) => setTransferForm({ ...transferForm, amount: e.target.value })}
              required
            />
            <input
              className="input"
              placeholder="Message / note (optional)"
              value={transferForm.note}
              onChange={(e) => setTransferForm({ ...transferForm, note: e.target.value })}
            />

            {transferStatus && (
              <p className={`text-sm font-medium ${typeof transferStatus === 'object' && transferStatus?.type === 'error' ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                {typeof transferStatus === 'object' ? transferStatus.text : transferStatus}
              </p>
            )}
            <button className="btn w-full !rounded-xl !py-3 text-base font-semibold">Transfer</button>
          </form>

          <div className="card p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-700 dark:text-slate-100">Shared account activity</h2>
              <span className="text-xs text-slate-400 dark:text-slate-500">{transferHistory.length} transfers</span>
            </div>
            {transferHistory.length === 0 ? (
              <p className="py-10 text-center text-sm text-slate-400 dark:text-slate-500">No transfers yet. Your sent and received transfers will appear here.</p>
            ) : (
              <ul className="divide-y divide-slate-200 dark:divide-slate-700">
                {transferHistory.map((transaction) => {
                  const sent = transaction.type === 'expense';
                  return (
                    <li key={transaction._id} className="flex items-center justify-between gap-3 py-3">
                      <div className="min-w-0">
                        <p className="truncate font-medium text-slate-800 dark:text-slate-100">
                          {sent ? 'Sent' : 'Received'} · {transaction.description || 'Account transfer'}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {new Date(transaction.date).toLocaleDateString('en-IN')}
                        </p>
                      </div>
                      <span className={`shrink-0 font-semibold ${sent ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                        {sent ? '-' : '+'}₹{Number(transaction.amount || 0).toLocaleString('en-IN')}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>}

        {(activePage === '/budgets' || activePage === '/goals') && <PlanningForms section={activePage.slice(1)} month={month} onSaved={load} />}

        {(activePage === '/budgets' || activePage === '/goals' || activePage === '/') && <section className="grid gap-6 lg:grid-cols-3">
          {(activePage === '/budgets' || activePage === '/') && <div className="card p-5 lg:col-span-1">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-700 dark:text-slate-100">Budgets</h2>
              <span className="text-xs text-slate-400">This month</span>
            </div>
            <div className="space-y-3">
              {budgetCards.length === 0 && <p className="text-sm text-slate-400">No budget set yet.</p>}
              {budgetCards.map((budget) => (
                <div key={budget._id} className="rounded-2xl bg-slate-50 p-3 dark:bg-slate-800">
                  <div className="mb-1 flex items-center justify-between text-sm">
                    <span className="font-medium text-slate-700 dark:text-slate-200">{budget.category}</span>
                    <span className="text-slate-500 dark:text-slate-400">₹{Number(budget.spent || 0).toLocaleString('en-IN')} / ₹{Number(budget.limit || 0).toLocaleString('en-IN')}</span>
                  </div>
                  <div className="h-2.5 rounded-full bg-slate-200 dark:bg-slate-700">
                    <div className="h-2.5 rounded-full bg-gradient-to-r from-indigo-500 to-violet-500" style={{ width: `${Math.min(100, Number(budget.percent || 0))}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </div>}

          {(activePage === '/goals' || activePage === '/') && <div className="card p-5 lg:col-span-1">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-700 dark:text-slate-100">Financial goals</h2>
            </div>
            <div className="space-y-3">
              {goalCards.length === 0 && <p className="text-sm text-slate-400">No goals added yet.</p>}
              {goalCards.map((goal) => (
                <div key={goal._id} className="rounded-2xl bg-slate-50 p-3 dark:bg-slate-800">
                  {(() => {
                    const plan = goalMonthlyPlan(goal, monthlyIncome.amount, clock);
                    return <>
                  <div className="mb-1 flex items-center justify-between text-sm">
                    <span className="font-medium text-slate-700 dark:text-slate-200">{goal.icon} {goal.name}</span>
                    <span className="text-slate-500 dark:text-slate-400">{Math.round(goal.percent || 0)}%</span>
                  </div>
                  <div className="h-2.5 rounded-full bg-slate-200 dark:bg-slate-700">
                    <div className="h-2.5 rounded-full bg-gradient-to-r from-emerald-500 to-teal-500" style={{ width: `${Math.min(100, Number(goal.percent || 0))}%` }} />
                  </div>
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">₹{Number(goal.saved || 0).toLocaleString('en-IN')} / ₹{Number(goal.target || 0).toLocaleString('en-IN')}</p>
                  {plan && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Monthly target: {inr(plan.monthlyTarget)} · {plan.incomeShare == null ? 'Set monthly income to see its share' : `${plan.incomeShare.toFixed(1)}% of monthly income`}</p>}
                  {goal.completedAt && <p className="mt-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">Completed successfully</p>}
                    </>;
                  })()}
                </div>
              ))}
            </div>
          </div>}

          {activePage === '/' && <div className="card p-5 lg:col-span-1">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-700 dark:text-slate-100">Recurring</h2>
              <span className="text-xs text-slate-400">Upcoming</span>
            </div>
            <div className="space-y-3">
              {recurringItems.length === 0 && <p className="text-sm text-slate-400">No recurring items yet.</p>}
              {recurringItems.map((item) => (
                <div key={item._id} className="rounded-2xl bg-slate-50 p-3 dark:bg-slate-800">
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-medium text-slate-700 dark:text-slate-200">{item.title}</span>
                    <span className={`font-semibold ${item.type === 'expense' ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                      ₹{Number(item.amount || 0).toLocaleString('en-IN')}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{item.interval} · {item.category} · next {new Date(item.nextDate).toLocaleDateString('en-IN')}</p>
                </div>
              ))}
            </div>
          </div>}
        </section>}

        {activePage === '/analytics' && <Charts summary={summaryForDisplay} />}

        {activePage === '/reports' && <Reports />}

        {activePage === '/import' && <SmsImport onSaved={load} />}

        {activePage === '/security' && <SecuritySettings onLock={onLock} onReset={handleDataReset} />}

        {activePage === '/reminders' && <Reminders reminders={reminders} onChange={load} onComplete={clearReminderNotification} onNotify={() => sendUpcomingNotifications(true)} notificationPermission={notificationPermission} notificationMessage={reminderMessage} dueReminders={dueReminders} voiceEnabled={voiceEnabled} voiceSupported={'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window} onToggleVoice={toggleVoiceReminders} onSpeak={(reminder) => speakReminder(reminder)} pushEnabled={pushEnabled} pushStatus={pushStatus} onEnablePush={enableBackgroundPush} />}

        {activePage === '/transactions' && <section className="grid gap-6 lg:grid-cols-3">
          <div className="lg:col-span-1"><TransactionForm onAdded={load} summary={summary} /></div>
          <div className="lg:col-span-2"><TransactionList list={list} onChange={load} /></div>
        </section>}

      </div>
      {warningPopup.length > 0 && <div className="warning-backdrop fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
        <section role="alertdialog" aria-modal="true" aria-labelledby="warning-title" aria-describedby="warning-description" className="warning-panel w-full max-w-lg rounded-2xl border border-amber-300 bg-white p-6 shadow-2xl dark:border-amber-700 dark:bg-slate-900">
          <div className="flex items-start gap-4">
            <span aria-hidden="true" className="warning-symbol flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-amber-100 text-2xl text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">!</span>
            <div className="min-w-0 flex-1">
              <h2 id="warning-title" className="text-xl font-bold text-amber-800 dark:text-amber-200">Financial warning</h2>
              <p id="warning-description" className="mt-1 text-sm text-slate-600 dark:text-slate-300">Review these alerts before making your next transaction.</p>
            </div>
          </div>
          <ul className="mt-5 space-y-3">
            {warningPopup.map((alert, index) => <li key={`${alert.type}-${index}`} className="rounded-lg border-l-4 border-amber-500 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">{alert.message}</li>)}
          </ul>
          <div className="mt-6 flex justify-end gap-2">
            <button type="button" autoFocus className="btn !rounded-lg" onClick={() => setWarningPopup([])}>Dismiss</button>
          </div>
        </section>
      </div>}
    </div>
  );
}
