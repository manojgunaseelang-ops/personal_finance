import { useState, useRef, useEffect } from 'react';
import api from '../api';

const CATEGORIES = ['Food', 'Travel', 'Rent', 'Shopping', 'Bills', 'Health', 'Education', 'Entertainment', 'Salary', 'Investment', 'Other'];
const empty = { type: 'expense', amount: '', category: 'Food', description: '', date: new Date().toISOString().slice(0, 10) };

export default function TransactionForm({ onAdded, summary }) {
  const [form, setForm] = useState(empty);
  const [confirmOverspend, setConfirmOverspend] = useState(false);
  const [error, setError] = useState('');
  const [aiMode, setAiMode] = useState('prompt'); // 'prompt' | 'receipt' | 'none'
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiNotice, setAiNotice] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [receiptPreview, setReceiptPreview] = useState(null);
  const [suggestionMeta, setSuggestionMeta] = useState(null);

  const fileInputRef = useRef(null);
  const recognitionRef = useRef(null);

  const set = (k) => (e) => {
    setForm((current) => ({ ...current, [k]: e.target.value }));
    if (k === 'amount') setConfirmOverspend(false);
    if (k === 'category') setSuggestionMeta(null);
  };

  const amount = Number(form.amount || 0);
  const income = Number(summary?.income || 0);
  const currentExpenses = Number(summary?.expense || 0);
  const projectedExpenses = currentExpenses + amount;
  const willExceedIncome = form.type === 'expense' && amount > 0 && projectedExpenses > income;
  const currentDeficit = Math.max(0, currentExpenses - income);
  const projectedDeficit = Math.max(0, projectedExpenses - income);

  // Debounced AI auto-categorization when typing description
  useEffect(() => {
    const text = form.description?.trim();
    if (!text || text.length < 2) return;

    const timer = setTimeout(async () => {
      try {
        const { data } = await api.post('/transactions/ai-suggest-category', { description: text });
        if (data?.category && data.category !== 'Other') {
          setForm((current) => ({ ...current, category: data.category }));
          setSuggestionMeta({
            source: data.source || 'gemini',
            confidence: data.confidence || 0.85,
          });
        }
      } catch {
        // Soft fallback; no interruption
      }
    }, 500);

    return () => clearTimeout(timer);
  }, [form.description]);

  // Speech Recognition setup
  const toggleSpeech = () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setAiNotice('Voice recognition is not supported in this browser.');
      return;
    }

    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.lang = 'en-IN';

      recognition.onstart = () => {
        setIsListening(true);
        setAiNotice('🎙️ Listening... Speak your transaction details.');
      };

      recognition.onresult = (event) => {
        const transcript = event.results[0][0].transcript;
        setAiPrompt(transcript);
        setIsListening(false);
        setAiNotice(`Heard: "${transcript}"`);
      };

      recognition.onerror = (event) => {
        setIsListening(false);
        setAiNotice(`Voice error: ${event.error}`);
      };

      recognition.onend = () => {
        setIsListening(false);
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch (e) {
      setIsListening(false);
      setAiNotice(`Voice error: ${e.message}`);
    }
  };

  // AI Natural Language Parsing
  const handleParseText = async (customText) => {
    const text = (customText || aiPrompt).trim();
    if (!text) {
      setAiNotice('Please enter or speak a transaction description.');
      return;
    }

    setAiLoading(true);
    setAiNotice('');
    try {
      const { data } = await api.post('/transactions/ai-parse-text', { text });
      setForm({
        type: data.type || 'expense',
        amount: data.amount ? String(data.amount) : '',
        category: data.category || 'Other',
        description: data.description || text,
        date: data.date || new Date().toISOString().slice(0, 10),
      });
      setSuggestionMeta({ source: data.provider || 'gemini', confidence: 0.90 });
      setAiNotice(`✨ AI extracted: ₹${data.amount || 0} · ${data.category} · ${data.type}`);
    } catch (err) {
      setAiNotice(err.response?.data?.message || 'AI parsing failed. Please fill manually.');
    } finally {
      setAiLoading(false);
    }
  };

  // AI Receipt / Image OCR
  const handleReceiptUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setAiNotice('Please select an image file (PNG, JPG, WEBP).');
      return;
    }

    const reader = new FileReader();
    reader.onload = async () => {
      const base64Data = reader.result;
      setReceiptPreview(base64Data);
      setAiLoading(true);
      setAiNotice('🔍 Gemini Vision is scanning your receipt/screenshot...');

      try {
        const { data } = await api.post('/transactions/ai-parse-image', {
          image: base64Data,
          mimeType: file.type,
        });

        setForm({
          type: data.type || 'expense',
          amount: data.amount ? String(data.amount) : '',
          category: data.category || 'Other',
          description: data.description || data.merchant || 'Receipt Expense',
          date: data.date || new Date().toISOString().slice(0, 10),
        });
        setSuggestionMeta({ source: 'gemini', confidence: 0.92 });
        setAiNotice(`✨ Receipt scanned: ₹${data.amount || 0} at ${data.merchant || data.category}`);
      } catch (err) {
        setAiNotice(err.response?.data?.message || 'Receipt scan failed. Please enter details manually.');
      } finally {
        setAiLoading(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const submit = async (e) => {
    e.preventDefault();
    if (willExceedIncome && !confirmOverspend) {
      setConfirmOverspend(true);
      return;
    }
    setError('');
    try {
      await api.post('/transactions', { ...form, amount });
      setForm(empty);
      setConfirmOverspend(false);
      setReceiptPreview(null);
      setAiPrompt('');
      setAiNotice('Transaction recorded successfully.');
      setSuggestionMeta(null);
      await onAdded();
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not save transaction.');
    }
  };

  return (
    <form onSubmit={submit} className="card space-y-4 p-5">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-slate-700 dark:text-slate-100">Add transaction</h2>
        <span className="rounded-full bg-indigo-50 px-2 py-1 text-xs font-medium text-indigo-600 dark:bg-indigo-500/10 dark:text-indigo-300">
          ✨ AI Powered
        </span>
      </div>

      {/* AI Quick-Fill Bar */}
      <div className="rounded-2xl border border-indigo-100 bg-gradient-to-br from-indigo-50/70 to-violet-50/50 p-3.5 dark:border-indigo-900/40 dark:from-indigo-950/30 dark:to-violet-950/20">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
            <span>✨ AI Smart Fill</span>
          </div>
          <div className="flex gap-1">
            <button
              type="button"
              onClick={() => setAiMode(aiMode === 'prompt' ? 'none' : 'prompt')}
              className={`rounded-lg px-2 py-0.5 text-xs font-medium transition ${aiMode === 'prompt' ? 'bg-indigo-600 text-white shadow-sm' : 'bg-white/80 text-slate-600 hover:bg-white dark:bg-slate-800 dark:text-slate-300'}`}
            >
              🎙️ Voice / Prompt
            </button>
            <button
              type="button"
              onClick={() => setAiMode(aiMode === 'receipt' ? 'none' : 'receipt')}
              className={`rounded-lg px-2 py-0.5 text-xs font-medium transition ${aiMode === 'receipt' ? 'bg-indigo-600 text-white shadow-sm' : 'bg-white/80 text-slate-600 hover:bg-white dark:bg-slate-800 dark:text-slate-300'}`}
            >
              📷 Receipt Scan
            </button>
          </div>
        </div>

        {/* Prompt & Voice Mode */}
        {aiMode === 'prompt' && (
          <div className="space-y-2 pt-1">
            <div className="relative flex items-center">
              <input
                className="input !pr-20 !text-sm"
                placeholder="e.g. Paid ₹450 for coffee at Starbucks yesterday"
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleParseText(); } }}
                disabled={aiLoading}
              />
              <div className="absolute right-1.5 flex items-center gap-1">
                <button
                  type="button"
                  onClick={toggleSpeech}
                  title={isListening ? 'Stop listening' : 'Speak details'}
                  className={`flex h-7 w-7 items-center justify-center rounded-lg text-sm transition ${isListening ? 'animate-pulse bg-rose-500 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-200'}`}
                >
                  {isListening ? '⏹️' : '🎙️'}
                </button>
                <button
                  type="button"
                  onClick={() => handleParseText()}
                  disabled={aiLoading || !aiPrompt.trim()}
                  className="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white transition hover:bg-indigo-700 disabled:opacity-50"
                >
                  {aiLoading ? '...' : 'Fill'}
                </button>
              </div>
            </div>

            {/* Quick Suggestions */}
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="font-medium">Try:</span>
              <button
                type="button"
                onClick={() => { setAiPrompt('Swiggy dinner ₹650 yesterday'); handleParseText('Swiggy dinner ₹650 yesterday'); }}
                className="rounded-md bg-white/90 px-2 py-0.5 hover:bg-indigo-50 hover:text-indigo-600 dark:bg-slate-800 dark:hover:bg-slate-700"
              >
                Swiggy dinner ₹650
              </button>
              <button
                type="button"
                onClick={() => { setAiPrompt('Uber cab to airport ₹420'); handleParseText('Uber cab to airport ₹420'); }}
                className="rounded-md bg-white/90 px-2 py-0.5 hover:bg-indigo-50 hover:text-indigo-600 dark:bg-slate-800 dark:hover:bg-slate-700"
              >
                Uber cab ₹420
              </button>
              <button
                type="button"
                onClick={() => { setAiPrompt('Received bonus ₹25,000'); handleParseText('Received bonus ₹25,000'); }}
                className="rounded-md bg-white/90 px-2 py-0.5 hover:bg-indigo-50 hover:text-indigo-600 dark:bg-slate-800 dark:hover:bg-slate-700"
              >
                Bonus ₹25,000
              </button>
            </div>
          </div>
        )}

        {/* Receipt / Screenshot Mode */}
        {aiMode === 'receipt' && (
          <div className="space-y-2 pt-1">
            <div className="flex items-center gap-3">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="sr-only"
                onChange={handleReceiptUpload}
                disabled={aiLoading}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={aiLoading}
                className="soft-button flex flex-1 items-center justify-center gap-2 !py-2 text-xs font-semibold"
              >
                📁 Choose receipt or UPI screenshot
              </button>
            </div>
            {receiptPreview && (
              <div className="flex items-center gap-3 rounded-xl bg-white/80 p-2 dark:bg-slate-800/80">
                <img src={receiptPreview} alt="Receipt preview" className="h-12 w-12 rounded-lg object-cover border border-slate-200 dark:border-slate-700" />
                <div className="flex-1 text-xs text-slate-500">
                  <p className="font-medium text-slate-700 dark:text-slate-200">Image loaded</p>
                  <p className="text-[11px]">Details auto-extracted below</p>
                </div>
              </div>
            )}
          </div>
        )}

        {aiNotice && (
          <p role="status" className="mt-2 text-xs font-medium text-indigo-700 dark:text-indigo-300">
            {aiNotice}
          </p>
        )}
      </div>

      {/* Transaction Type Selector */}
      <div className="flex rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
        <button
          type="button"
          onClick={() => setForm((c) => ({ ...c, type: 'expense' }))}
          className={`flex-1 rounded-lg py-1.5 text-xs font-semibold transition ${form.type === 'expense' ? 'bg-white text-rose-600 shadow-sm dark:bg-slate-700 dark:text-rose-400' : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'}`}
        >
          Expense
        </button>
        <button
          type="button"
          onClick={() => setForm((c) => ({ ...c, type: 'income' }))}
          className={`flex-1 rounded-lg py-1.5 text-xs font-semibold transition ${form.type === 'income' ? 'bg-white text-emerald-600 shadow-sm dark:bg-slate-700 dark:text-emerald-400' : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'}`}
        >
          Income
        </button>
      </div>

      <label className="block text-xs font-medium text-slate-500 dark:text-slate-400">
        Amount (₹)
        <input
          className="input mt-1"
          type="number"
          min="0"
          step="0.01"
          placeholder="0.00"
          value={form.amount}
          onChange={set('amount')}
          required
        />
      </label>

      {willExceedIncome && (
        <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
          <p className="font-semibold">Spending exceeds recorded income</p>
          <p className="mt-1">
            {currentDeficit > 0 ? `Your expenses are already ₹${currentDeficit.toLocaleString('en-IN')} above income. ` : ''}
            This expense would leave expenses ₹{projectedDeficit.toLocaleString('en-IN')} above income. Consider reducing the amount or reviewing nonessential spending.
          </p>
        </div>
      )}

      <div>
        <div className="mb-1 flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
          <span>Category</span>
          {suggestionMeta && (
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                suggestionMeta.source === 'learned'
                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                  : suggestionMeta.source === 'gemini'
                  ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300'
                  : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              {suggestionMeta.source === 'learned'
                ? 'Learned from your history'
                : suggestionMeta.source === 'gemini'
                ? 'AI suggested'
                : 'Rule based'}{' '}
              ({Math.round((suggestionMeta.confidence || 0.8) * 100)}%)
            </span>
          )}
        </div>
        <select className="input" value={form.category} onChange={set('category')}>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      <label className="block text-xs font-medium text-slate-500 dark:text-slate-400">
        Description / Merchant
        <input
          className="input mt-1"
          placeholder="e.g. Grocery from DMart, Coffee, Swiggy"
          value={form.description}
          onChange={set('description')}
        />
      </label>

      <label className="block text-xs font-medium text-slate-500 dark:text-slate-400">
        Date
        <input className="input mt-1" type="date" value={form.date} onChange={set('date')} required />
      </label>

      {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}

      <button
        type="submit"
        className={`btn w-full !rounded-xl !py-3 text-base font-semibold ${willExceedIncome ? '!from-amber-600 !to-amber-700 dark:!from-amber-500 dark:!to-amber-600' : ''}`}
      >
        {willExceedIncome && confirmOverspend ? 'Confirm expense anyway' : willExceedIncome ? 'Review warning' : `Add ${form.type === 'income' ? 'income' : 'expense'}`}
      </button>

      {willExceedIncome && confirmOverspend && (
        <button type="button" className="soft-button w-full" onClick={() => setConfirmOverspend(false)}>
          Go back and adjust
        </button>
      )}
    </form>
  );
}
