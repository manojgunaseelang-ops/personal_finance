import { useState } from 'react';
import api from '../api';

const CATEGORIES = ['Food', 'Travel', 'Rent', 'Shopping', 'Bills', 'Health', 'Education', 'Entertainment', 'Salary', 'Investment', 'Other'];

const SAMPLE_MESSAGES = [
  {
    label: '💳 HDFC Debit',
    text: 'Dear Customer, INR 1,450.00 has been debited from your A/C **4321 on 22-OCT-26 at ZOMATO. Avail Bal: INR 45,210.00.',
  },
  {
    label: '📱 UPI Payment',
    text: 'Paid Rs. 380.00 to uber.india@icici via UPI on 23-OCT-26. UPI Ref 329182910394.',
  },
  {
    label: '💼 Salary Credit',
    text: 'Your A/C **4321 is credited with INR 65,000.00 on 01-OCT-26 by Salary - Tech Mahindra Ltd. Avail Bal INR 1,12,500.00.',
  },
  {
    label: '📑 Multi-SMS Batch',
    text: `Dear Customer, INR 2,199.00 debited from A/C **4321 on 21-OCT-26 at AMAZON INDIA.\n\nPaid Rs. 450.00 to starbucks@hdfc via UPI on 22-OCT-26 for coffee.\n\nINR 1,200.00 debited from your card for Airtel Fiber broadband recharge.`,
  },
];

export default function SmsImport({ onSaved }) {
  const [messageText, setMessageText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [parsedList, setParsedList] = useState([]);
  const [selectedIndices, setSelectedIndices] = useState(new Set());
  const [provider, setProvider] = useState(null);
  const [notice, setNotice] = useState('');

  const readFile = async (event) => {
    const file = event.target.files?.[0];
    if (file) {
      const content = await file.text();
      setMessageText(content);
    }
  };

  const handleAiParse = async (customText) => {
    const text = (customText || messageText).trim();
    if (!text) {
      setNotice('Please paste SMS text or choose a sample to parse.');
      return;
    }

    setParsing(true);
    setNotice('');
    setParsedList([]);
    try {
      const { data } = await api.post('/transactions/ai-parse-sms', { text });
      const transactions = data.transactions || [];
      if (!transactions.length) {
        setNotice('Could not detect transactions in the text.');
        return;
      }
      setParsedList(transactions);
      setSelectedIndices(new Set(transactions.map((_, i) => i)));
      setProvider(data.provider || 'gemini');
      setNotice(`Detected ${transactions.length} transaction${transactions.length === 1 ? '' : 's'}. Review and confirm below.`);
    } catch (err) {
      setNotice(err.response?.data?.message || 'Failed to parse SMS.');
    } finally {
      setParsing(false);
    }
  };

  const toggleSelect = (index) => {
    const next = new Set(selectedIndices);
    if (next.has(index)) next.delete(index);
    else next.add(index);
    setSelectedIndices(next);
  };

  const toggleAll = () => {
    if (selectedIndices.size === parsedList.length) {
      setSelectedIndices(new Set());
    } else {
      setSelectedIndices(new Set(parsedList.map((_, i) => i)));
    }
  };

  const updateItem = (index, field, value) => {
    setParsedList((current) => current.map((item, i) => (i === index ? { ...item, [field]: value } : item)));
  };

  const handleBulkSave = async () => {
    const toSave = parsedList.filter((_, i) => selectedIndices.has(i));
    if (!toSave.length) {
      setNotice('Please select at least one transaction to import.');
      return;
    }

    setImporting(true);
    setNotice('');
    try {
      const { data } = await api.post('/transactions/bulk', { transactions: toSave });
      setNotice(data.message || `Imported ${toSave.length} transactions successfully.`);
      setParsedList([]);
      setSelectedIndices(new Set());
      setMessageText('');
      await onSaved();
    } catch (err) {
      setNotice(err.response?.data?.message || 'Failed to import transactions.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <section className="card space-y-5 p-6">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4 dark:border-slate-800">
        <div>
          <h2 className="text-xl font-bold text-slate-800 dark:text-white flex items-center gap-2">
            <span>📨 AI SMS & Bank Message Parser</span>
            <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-600 dark:bg-indigo-500/10 dark:text-indigo-300">
              Gemini AI
            </span>
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Paste any bank SMS, UPI notification, or transaction statements. The AI extracts amounts, dates, merchants, and categories.
          </p>
        </div>
      </div>

      {/* Quick Test Samples */}
      <div className="space-y-1.5">
        <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Click a sample to try instantly:</p>
        <div className="flex flex-wrap gap-2">
          {SAMPLE_MESSAGES.map((sample, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => {
                setMessageText(sample.text);
                handleAiParse(sample.text);
              }}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-indigo-600 dark:hover:bg-indigo-950/40"
            >
              {sample.label}
            </button>
          ))}
        </div>
      </div>

      <textarea
        className="input min-h-32 text-sm leading-relaxed"
        value={messageText}
        onChange={(event) => setMessageText(event.target.value)}
        placeholder="Paste one or multiple SMS messages here, e.g.&#10;Rs. 1,450.00 debited from your A/C on 22-OCT-26 at Zomato.&#10;Paid Rs. 380.00 to uber.india@icici via UPI..."
      />

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="btn flex items-center gap-2 !py-2.5 !px-5 text-sm font-semibold"
          onClick={() => handleAiParse()}
          disabled={parsing || !messageText.trim()}
        >
          {parsing ? (
            <>
              <span className="animate-spin">⏳</span> AI Parsing...
            </>
          ) : (
            <>
              <span>✨</span> Parse with AI
            </>
          )}
        </button>

        <label className="soft-button cursor-pointer text-xs font-medium">
          📁 Choose text or CSV file
          <input className="sr-only" type="file" accept=".txt,.csv,text/plain,text/csv" onChange={readFile} />
        </label>

        {parsedList.length > 0 && provider && (
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Engine: {provider === 'gemini' ? '✨ Gemini 3.8 Flash' : '⚡ Local Fallback'}
          </span>
        )}
      </div>

      {notice && (
        <div className="rounded-xl bg-indigo-50/80 p-3 text-xs font-medium text-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-200">
          {notice}
        </div>
      )}

      {/* Review & Bulk Import Table */}
      {parsedList.length > 0 && (
        <div className="space-y-4 pt-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="select-all"
                checked={selectedIndices.size === parsedList.length && parsedList.length > 0}
                onChange={toggleAll}
                className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <label htmlFor="select-all" className="text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
                Select All ({selectedIndices.size}/{parsedList.length})
              </label>
            </div>
            <button
              type="button"
              onClick={handleBulkSave}
              disabled={importing || selectedIndices.size === 0}
              className="btn !py-2 !px-4 text-xs font-semibold disabled:opacity-50"
            >
              {importing ? 'Saving...' : `Import Selected (${selectedIndices.size})`}
            </button>
          </div>

          <div className="space-y-3">
            {parsedList.map((item, idx) => {
              const isSelected = selectedIndices.has(idx);
              return (
                <div
                  key={idx}
                  className={`rounded-2xl border p-4 transition ${isSelected ? 'border-indigo-300 bg-indigo-50/20 dark:border-indigo-700 dark:bg-indigo-950/10' : 'border-slate-200 bg-white opacity-70 dark:border-slate-800 dark:bg-slate-900'}`}
                >
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleSelect(idx)}
                      className="mt-1 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <div className="grid flex-1 gap-3 sm:grid-cols-2 md:grid-cols-4">
                      <label className="text-xs text-slate-500">
                        Type
                        <select
                          className="input mt-1 !py-1 text-xs"
                          value={item.type}
                          onChange={(e) => updateItem(idx, 'type', e.target.value)}
                        >
                          <option value="expense">Expense</option>
                          <option value="income">Income</option>
                        </select>
                      </label>

                      <label className="text-xs text-slate-500">
                        Amount (₹)
                        <input
                          className="input mt-1 !py-1 text-xs"
                          type="number"
                          step="0.01"
                          value={item.amount}
                          onChange={(e) => updateItem(idx, 'amount', Number(e.target.value))}
                        />
                      </label>

                      <label className="text-xs text-slate-500">
                        Category
                        <select
                          className="input mt-1 !py-1 text-xs"
                          value={item.category}
                          onChange={(e) => updateItem(idx, 'category', e.target.value)}
                        >
                          {CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="text-xs text-slate-500">
                        Date
                        <input
                          className="input mt-1 !py-1 text-xs"
                          type="date"
                          value={item.date}
                          onChange={(e) => updateItem(idx, 'date', e.target.value)}
                        />
                      </label>

                      <div className="sm:col-span-2 md:col-span-4">
                        <label className="text-xs text-slate-500">
                          Description
                          <input
                            className="input mt-1 !py-1 text-xs"
                            value={item.description}
                            onChange={(e) => updateItem(idx, 'description', e.target.value)}
                          />
                        </label>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="button"
              onClick={handleBulkSave}
              disabled={importing || selectedIndices.size === 0}
              className="btn !py-2.5 !px-6 text-sm font-semibold disabled:opacity-50"
            >
              {importing ? 'Importing Transactions...' : `Save ${selectedIndices.size} Transaction${selectedIndices.size === 1 ? '' : 's'}`}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}