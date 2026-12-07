const router = require('express').Router();
const PDFDocument = require('pdfkit');
const auth = require('../middleware/auth');
const Transaction = require('../models/Transaction');
const User = require('../models/User');
const Budget = require('../models/Budget');
const Goal = require('../models/Goal');
const RecurringTransaction = require('../models/RecurringTransaction');
const Reminder = require('../models/Reminder');
const MonthlyIncome = require('../models/MonthlyIncome');
const {
  parseNaturalLanguage,
  parseReceiptImage,
  parseBankSms,
  suggestCategory,
} = require('../services/geminiParser');
const { learn, getRecentExamples } = require('../services/learningCategorizer');
const { detectAnomalies } = require('../services/anomalyDetector');
const { forecastMonth } = require('../services/forecast');

router.use(auth);

router.delete('/reset', async (req, res) => {
  try {
    const userId = req.userId;
    const [transactions, budgets, goals, recurring, reminders, monthlyIncome] = await Promise.all([
      Transaction.deleteMany({ user: userId }),
      Budget.deleteMany({ user: userId }),
      Goal.deleteMany({ user: userId }),
      RecurringTransaction.deleteMany({ user: userId }),
      Reminder.deleteMany({ user: userId }),
      MonthlyIncome.deleteMany({ user: userId }),
      User.updateOne({ _id: userId }, { $set: { notifications: [], pushSubscriptions: [] } }),
    ]);
    res.json({
      message: 'Your financial data, reminders, notifications, and push subscriptions have been reset. Your account and security PIN are unchanged.',
      deleted: {
        transactions: transactions.deletedCount,
        budgets: budgets.deletedCount,
        goals: goals.deletedCount,
        recurring: recurring.deletedCount,
        reminders: reminders.deletedCount,
        monthlyIncome: monthlyIncome.deletedCount,
      },
    });
  } catch (error) {
    console.error('Account data reset failed:', error.message);
    res.status(500).json({ message: 'Could not reset financial data. Please try again.' });
  }
});

const inr = (n) => 'Rs. ' + Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2 });
const fmt = (d) => new Date(d).toLocaleDateString('en-IN');

function startPdf(res, filename) {
  const doc = new PDFDocument({ margin: 50 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  doc.pipe(res);
  return doc;
}
function header(doc, title, user) {
  doc.fontSize(22).fillColor('#0f172a').text('Finance Tracker');
  doc.fontSize(12).fillColor('#64748b').text(title);
  doc.moveDown().fillColor('#0f172a').text(`Billed to: ${user.name} (${user.email})`);
  doc.text(`Generated: ${fmt(Date.now())}`);
  doc.moveDown();
  doc.moveTo(50, doc.y).lineTo(545, doc.y).strokeColor('#cbd5e1').stroke().moveDown();
}

async function applyMonthlyIncome(userId, transactions, start, end) {
  const firstMonth = start.toISOString().slice(0, 7);
  const lastDate = new Date(end.getTime() - 1);
  const lastMonth = lastDate.toISOString().slice(0, 7);
  const configured = await MonthlyIncome.find({ user: userId, month: { $gte: firstMonth, $lte: lastMonth } }).lean();
  if (!configured.length) return transactions;

  const recordsByMonth = new Map(configured.map((record) => [record.month, record]));
  const result = transactions.filter((transaction) => transaction.type !== 'income' || !recordsByMonth.has(new Date(transaction.date).toISOString().slice(0, 7)));
  for (const record of configured) {
    const [year, month] = record.month.split('-').map(Number);
    const monthStart = new Date(Date.UTC(year, month - 1, 1));
    const monthEnd = new Date(Date.UTC(year, month, 1));
    const overlapStart = new Date(Math.max(start.getTime(), monthStart.getTime()));
    const overlapEnd = new Date(Math.min(end.getTime(), monthEnd.getTime()));
    const fraction = (overlapEnd - overlapStart) / (monthEnd - monthStart);
    if (fraction <= 0) continue;
    result.push({
      _id: `monthly-income-${record.month}`,
      type: 'income',
      amount: Math.round(record.amount * fraction * 100) / 100,
      category: 'Monthly income',
      description: fraction < 1 ? 'Prorated monthly income' : 'Monthly income',
      date: overlapStart,
    });
  }
  return result.sort((a, b) => new Date(a.date) - new Date(b.date));
}

async function incomeHistory(userId, transactions) {
  const configured = await MonthlyIncome.find({ user: userId }).select('month').lean();
  const months = [
    ...transactions.map((item) => new Date(item.date).toISOString().slice(0, 7)),
    ...configured.map((item) => item.month),
  ].sort();
  if (!months.length) return [];
  const [firstYear, firstMonth] = months[0].split('-').map(Number);
  const [lastYear, lastMonth] = months[months.length - 1].split('-').map(Number);
  const start = new Date(Date.UTC(firstYear, firstMonth - 1, 1));
  const end = new Date(Date.UTC(lastYear, lastMonth, 1));
  return applyMonthlyIncome(userId, transactions, start, end);
}

async function processDueRecurring(userId) {
  const now = new Date();
  const dueItems = await RecurringTransaction.find({ user: userId, active: true, nextDate: { $lte: now } });
  for (const item of dueItems) {
    const dueDate = new Date(item.nextDate);
    let nextDate = new Date(item.nextDate);
    const originalDay = nextDate.getDate();
    do {
      if (item.interval === 'weekly') {
        nextDate.setDate(nextDate.getDate() + 7);
      } else if (item.interval === 'yearly') {
        nextDate.setFullYear(nextDate.getFullYear() + 1);
        if (nextDate.getDate() !== originalDay) nextDate.setDate(0);
      } else {
        nextDate.setDate(1);
        nextDate.setMonth(nextDate.getMonth() + 1);
        nextDate.setDate(Math.min(originalDay, new Date(nextDate.getFullYear(), nextDate.getMonth() + 1, 0).getDate()));
      }
    } while (nextDate <= now);

    const claimed = await RecurringTransaction.findOneAndUpdate(
      { _id: item._id, nextDate: item.nextDate, active: true },
      { $set: { nextDate } },
      { new: false }
    );
    if (!claimed) continue;
    await Transaction.create({
      user: userId,
      type: item.type,
      amount: item.amount,
      category: item.category,
      description: item.description || item.title,
      date: dueDate,
    });
  }
}

// ---- CRUD ----
router.get('/', async (req, res) => {
  const query = { user: req.userId };
  if (['income', 'expense'].includes(req.query.type)) query.type = req.query.type;
  if (req.query.from || req.query.to) {
    query.date = {};
    if (req.query.from) query.date.$gte = new Date(req.query.from);
    if (req.query.to) query.date.$lte = new Date(req.query.to);
  }
  if (req.query.search) {
    const expression = new RegExp(String(req.query.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    query.$or = [{ category: expression }, { description: expression }];
  }
  res.json(await Transaction.find(query).sort({ date: -1 }));
});

router.post('/', async (req, res) => {
  try {
    const { type, amount, category, description, date } = req.body;
    const doc = await Transaction.create({ type, amount, category, description, date, user: req.userId });
    if (description && category) {
      learn(req.userId, description, category).catch(() => {});
    }
    res.json(doc);
  } catch (e) { res.status(400).json({ message: e.message }); }
});

router.post('/bulk', async (req, res) => {
  try {
    const items = Array.isArray(req.body.transactions) ? req.body.transactions : [];
    if (!items.length) {
      return res.status(400).json({ message: 'No transactions provided to import.' });
    }
    const docs = items.map((item) => ({
      user: req.userId,
      type: item.type === 'income' ? 'income' : 'expense',
      amount: Math.abs(Number(item.amount) || 0),
      category: String(item.category || 'Other').trim(),
      description: String(item.description || '').trim(),
      date: item.date ? new Date(item.date) : new Date(),
    })).filter((item) => item.amount > 0);

    if (!docs.length) {
      return res.status(400).json({ message: 'None of the provided items had a valid positive amount.' });
    }

    const created = await Transaction.insertMany(docs);
    for (const item of docs) {
      if (item.description && item.category) {
        learn(req.userId, item.description, item.category).catch(() => {});
      }
    }
    res.json({
      message: `Successfully imported ${created.length} transaction${created.length === 1 ? '' : 's'}.`,
      count: created.length,
      transactions: created,
    });
  } catch (err) {
    res.status(500).json({ message: err.message || 'Failed to bulk import transactions.' });
  }
});

router.post('/ai-parse-text', async (req, res) => {
  const text = String(req.body.text || '').trim();
  if (!text) return res.status(400).json({ message: 'Text prompt is required.' });
  try {
    const result = await parseNaturalLanguage(text);
    res.json(result);
  } catch (err) {
    res.status(500).json({ message: err.message || 'Failed to parse text.' });
  }
});

router.post('/ai-parse-image', async (req, res) => {
  const { image, mimeType } = req.body;
  if (!image) return res.status(400).json({ message: 'Image data is required.' });
  try {
    const base64Data = image.replace(/^data:[^;]+;base64,/, '');
    const detectedMime = mimeType || (image.match(/^data:([^;]+);base64,/)?.[1] || 'image/jpeg');
    const result = await parseReceiptImage({ base64Data, mimeType: detectedMime });
    res.json(result);
  } catch (err) {
    res.status(500).json({ message: err.message || 'Failed to analyze receipt image.' });
  }
});

router.post('/ai-parse-sms', async (req, res) => {
  const text = String(req.body.text || req.body.message || '').trim();
  if (!text) return res.status(400).json({ message: 'SMS or notification text is required.' });
  try {
    const result = await parseBankSms(text);
    res.json(result);
  } catch (err) {
    res.status(500).json({ message: err.message || 'Failed to parse SMS.' });
  }
});

router.post('/ai-suggest-category', async (req, res) => {
  const description = String(req.body.description || '').trim();
  if (!description) return res.status(400).json({ message: 'Description is required.' });
  try {
    const recentExamples = await getRecentExamples(req.userId, 10);
    const result = await suggestCategory(description, { userId: req.userId, recentExamples });
    res.json(result);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/transfer', async (req, res) => {
  try {
    const rawEmail = req.body.toEmail || req.body.email;
    const { amount, note } = req.body;
    const transferAmount = Number(amount);
    const recipientEmail = String(rawEmail || '').trim().toLowerCase();
    if (!recipientEmail || !transferAmount || transferAmount <= 0) {
      return res.status(400).json({ message: 'Valid recipient email and amount are required.' });
    }

    const sender = await User.findById(req.userId);
    if (!sender) return res.status(404).json({ message: 'Sender not found' });

    if (recipientEmail === sender.email.toLowerCase()) {
      return res.status(400).json({ message: 'You cannot transfer money to yourself.' });
    }

    const recipient = await User.findOne({ email: recipientEmail });
    if (!recipient) return res.status(404).json({ message: 'Recipient not found. Ask them to login first.' });

    const message = note && note.trim() ? `${note.trim()} - transferred by ${sender.name}` : `Money transferred by ${sender.name}`;

    await Transaction.create({
      user: req.userId,
      type: 'expense',
      amount: transferAmount,
      category: 'Transfer',
      description: `Sent to ${recipient.name}${note ? `: ${note}` : ''}`,
      date: new Date(),
      relatedUser: recipient._id,
    });

    await Transaction.create({
      user: recipient._id,
      type: 'income',
      amount: transferAmount,
      category: 'Transfer Received',
      description: `Received from ${sender.name}${note ? `: ${note}` : ''}`,
      date: new Date(),
      relatedUser: req.userId,
    });

    recipient.notifications = recipient.notifications || [];
    recipient.notifications.unshift({
      sender: sender.name,
      senderEmail: sender.email,
      amount: transferAmount,
      message: `You received ₹${transferAmount.toLocaleString('en-IN')} from ${sender.name}${note ? ` - ${note}` : ''}`,
      createdAt: new Date(),
      seen: false,
    });
    await recipient.save();

    res.json({
      ok: true,
      message: `₹${transferAmount.toLocaleString('en-IN')} sent to ${recipient.name}. The message will appear when they log in.`,
    });
  } catch (e) {
    res.status(400).json({ message: e.message });
  }
});

router.put('/:id([0-9a-fA-F]{24})', async (req, res) => {
  const { type, amount, category, description, date } = req.body;
  const t = await Transaction.findOneAndUpdate(
    { _id: req.params.id, user: req.userId },
    { type, amount, category, description, date },
    { new: true, omitUndefined: true }
  );
  if (t) {
    if (t.description && t.category) {
      learn(req.userId, t.description, t.category).catch(() => {});
    }
    res.json(t);
  } else {
    res.status(404).json({ message: 'Not found' });
  }
});

router.delete('/:id', async (req, res) => {
  await Transaction.deleteOne({ _id: req.params.id, user: req.userId });
  res.json({ ok: true });
});

// ---- chart data ----
router.get('/summary', async (req, res) => {
  const raw = await Transaction.find({ user: req.userId });
  const all = await incomeHistory(req.userId, raw);
  let income = 0, expense = 0;
  const byCategory = {};
  const monthly = {};
  const currentMonth = new Date().toISOString().slice(0, 7);
  const monthBudget = await Budget.find({ user: req.userId, month: currentMonth });

  for (const t of all) {
    const key = new Date(t.date).toISOString().slice(0, 7);
    monthly[key] = monthly[key] || { month: key, income: 0, expense: 0 };
    if (t.type === 'income') { income += t.amount; monthly[key].income += t.amount; }
    else {
      expense += t.amount; monthly[key].expense += t.amount;
      byCategory[t.category] = (byCategory[t.category] || 0) + t.amount;
    }
  }

  const budgetAlerts = monthBudget.map((budget) => {
    const spent = all.filter((t) => t.type === 'expense' && t.category === budget.category && new Date(t.date).toISOString().slice(0, 7) === currentMonth).reduce((sum, t) => sum + Number(t.amount || 0), 0);
    const percent = budget.limit ? (spent / budget.limit) * 100 : 0;
    return {
      category: budget.category,
      limit: budget.limit,
      spent,
      remaining: budget.limit - spent,
      percent,
      warning: percent >= 80,
      exceeded: percent >= 100,
    };
  });

  res.json({
    income,
    expense,
    balance: income - expense,
    savings: income - expense,
    includesMonthlyIncomeTargets: true,
    categories: Object.entries(byCategory).map(([name, value]) => ({ name, value })),
    monthly: Object.values(monthly).sort((a, b) => a.month.localeCompare(b.month)).slice(-6),
    budgetAlerts,
    financialHealthScore: (() => {
      const savingsRate = income > 0 ? Math.max(0, ((income - expense) / income) * 100) : 0;
      const expenseRatio = income > 0 ? expense / income : 1;
      const savingsPoints = Math.min(40, Math.round(savingsRate * 1.2));
      const spendingPoints = expenseRatio <= 0.5 ? 30 : expenseRatio <= 0.7 ? 22 : expenseRatio <= 0.9 ? 12 : 0;
      const budgetPoints = Math.max(0, 30 - budgetAlerts.filter((alert) => alert.exceeded).length * 10 - budgetAlerts.filter((alert) => alert.warning && !alert.exceeded).length * 4);
      return Math.min(100, savingsPoints + spendingPoints + budgetPoints);
    })(),
    alerts: budgetAlerts.filter((b) => b.warning || b.exceeded).map((b) => ({
      type: b.exceeded ? 'budget-limit' : 'budget-warning',
      message: b.exceeded
        ? `${b.category} budget exceeded by ₹${(b.spent - b.limit).toLocaleString('en-IN')}`
        : `${b.category} is at ${Math.round(b.percent)}% of its monthly budget.`,
    })),
  });
});

router.get('/insights', async (req, res) => {
  const rawTransactions = await Transaction.find({ user: req.userId });
  const allTransactions = await incomeHistory(req.userId, rawTransactions);
  const summary = allTransactions.reduce((acc, t) => {
    const monthKey = new Date(t.date).toISOString().slice(0, 7);
    acc.monthly[monthKey] = acc.monthly[monthKey] || { month: monthKey, income: 0, expense: 0 };
    if (t.type === 'income') {
      acc.income += Number(t.amount || 0);
      acc.monthly[monthKey].income += Number(t.amount || 0);
    } else {
      acc.expense += Number(t.amount || 0);
      acc.monthly[monthKey].expense += Number(t.amount || 0);
      acc.byCategory[t.category] = (acc.byCategory[t.category] || 0) + Number(t.amount || 0);
    }
    return acc;
  }, { income: 0, expense: 0, byCategory: {}, monthly: {} });

  const month = new Date().toISOString().slice(0, 7);
  const budgets = await Budget.find({ user: req.userId, month }).sort({ category: 1 });
  const goals = await Goal.find({ user: req.userId }).sort({ createdAt: -1 });
  const recurring = await RecurringTransaction.find({ user: req.userId, active: true }).sort({ nextDate: 1 });
  const budgetData = [];
  for (const b of budgets) {
    const spentEntries = await Transaction.find({
      user: req.userId,
      type: 'expense',
      category: b.category,
      date: { $gte: new Date(`${b.month}-01T00:00:00.000Z`), $lt: new Date(`${b.month}-01T00:00:00.000Z`).setUTCMonth(Number(b.month.slice(5)) ) },
    });
    const spent = spentEntries.reduce((sum, t) => sum + Number(t.amount || 0), 0);
    const percent = b.limit ? (spent / b.limit) * 100 : 0;
    budgetData.push({
      ...b.toObject(),
      spent,
      remaining: b.limit - spent,
      percent,
      warning: percent >= 80,
      exceeded: percent >= 100,
    });
  }

  const goalData = goals.map((g) => ({
    ...g.toObject(),
    percent: g.target ? Math.min(100, (g.saved / g.target) * 100) : 0,
  }));

  const spendingAlerts = budgetData.filter((b) => b.warning || b.exceeded).map((b) => ({
    type: b.exceeded ? 'budget-limit' : 'budget-warning',
    message: b.exceeded ? `${b.category} exceeded by ₹${(b.spent - b.limit).toLocaleString('en-IN')}` : `${b.category} is at ${Math.round(b.percent)}% of its monthly budget`,
  }));
  if (summary.expense > summary.income) {
    spendingAlerts.unshift({
      type: 'income-exceeded',
      message: `Expenses exceed recorded income by ₹${(summary.expense - summary.income).toLocaleString('en-IN')}. Suggestion: review nonessential purchases and upcoming budgets.`,
    });
  }

  const anomalies = await detectAnomalies(req.userId).catch(() => []);

  const insights = {
    summary: {
      income: summary.income,
      expense: summary.expense,
      balance: summary.income - summary.expense,
      savings: summary.income - summary.expense,
      categories: Object.entries(summary.byCategory).map(([name, value]) => ({ name, value })),
      monthly: Object.values(summary.monthly).sort((a, b) => a.month.localeCompare(b.month)).slice(-6),
      budgetAlerts: budgetData.filter((b) => b.warning || b.exceeded).map((b) => ({
        category: b.category,
        message: b.exceeded ? `${b.category} is over budget by ₹${(b.spent - b.limit).toLocaleString('en-IN')}` : `${b.category} is at ${Math.round(b.percent)}% of budget`,
      })),
    },
    budgets: budgetData,
    goals: goalData,
    recurring,
    alerts: spendingAlerts,
    anomalies,
  };
  res.json(insights);
});

router.get('/anomalies', async (req, res) => {
  try {
    const list = await detectAnomalies(req.userId);
    res.json(list);
  } catch (err) {
    res.status(500).json({ message: err.message || 'Failed to detect anomalies' });
  }
});

router.get('/forecast', async (req, res) => {
  try {
    const data = await forecastMonth(req.userId);
    res.json(data);
  } catch (err) {
    res.status(500).json({ message: err.message || 'Failed to generate spending forecast' });
  }
});

router.get('/budgets', async (req, res) => {
  const month = req.query.month || new Date().toISOString().slice(0, 7);
  const budgets = await Budget.find({ user: req.userId, month }).sort({ category: 1 });
  const result = [];
  for (const budget of budgets) {
    const spent = await Transaction.aggregate([
      { $match: { user: budget.user, type: 'expense', category: budget.category, date: { $gte: new Date(`${month}-01T00:00:00.000Z`), $lt: new Date(`${month}-31T23:59:59.999Z`) } } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]);
    const total = spent[0]?.total || 0;
    result.push({ ...budget.toObject(), spent: total, remaining: budget.limit - total, percent: budget.limit ? (total / budget.limit) * 100 : 0 });
  }
  res.json(result);
});

router.post('/budgets', async (req, res) => {
  const { category, limit, month } = req.body;
  if (!category || !limit) return res.status(400).json({ message: 'Category and limit are required.' });
  const targetMonth = month || new Date().toISOString().slice(0, 7);
  const budget = await Budget.findOneAndUpdate(
    { user: req.userId, category, month: targetMonth },
    { user: req.userId, category, limit: Number(limit), month: targetMonth },
    { upsert: true, new: true }
  );
  res.json(budget);
});

router.get('/goals', async (req, res) => {
  const goals = await Goal.find({ user: req.userId }).sort({ createdAt: -1 });
  res.json(goals.map((g) => ({ ...g.toObject(), percent: g.target ? Math.min(100, (g.saved / g.target) * 100) : 0 })));
});

router.post('/goals', async (req, res) => {
  const { name, target, saved, deadline, icon, timeZone } = req.body;
  const targetAmount = Number(target);
  const startingSaved = Number(saved || 0);
  if (!name || !Number.isFinite(targetAmount) || targetAmount <= 0) return res.status(400).json({ message: 'Goal name and a target greater than zero are required.' });
  if (!Number.isFinite(startingSaved) || startingSaved < 0) return res.status(400).json({ message: 'Already saved must be a non-negative amount.' });
  let goalTimeZone = 'UTC';
  try {
    goalTimeZone = timeZone || 'UTC';
    new Intl.DateTimeFormat('en-US', { timeZone: goalTimeZone }).format(new Date());
  } catch {
    return res.status(400).json({ message: 'Choose a valid time zone.' });
  }
  const goal = await Goal.create({
    user: req.userId,
    name,
    target: targetAmount,
    saved: Math.min(startingSaved, targetAmount),
    deadline,
    timeZone: goalTimeZone,
    icon: icon || '🎯',
    completedAt: startingSaved >= targetAmount ? new Date() : null,
  });
  res.json(goal);
});

router.get('/recurring', async (req, res) => {
  const recurring = await RecurringTransaction.find({ user: req.userId, active: true }).sort({ nextDate: 1 });
  res.json(recurring);
});

router.post('/recurring/process-due', async (req, res) => {
  await processDueRecurring(req.userId);
  res.json({ ok: true });
});

router.post('/recurring', async (req, res) => {
  const { title, type, amount, category, interval, nextDate, description } = req.body;
  if (!title || !type || !amount || !category) return res.status(400).json({ message: 'All recurring details are required.' });
  const item = await RecurringTransaction.create({
    user: req.userId,
    title,
    type,
    amount: Number(amount),
    category,
    interval: interval || 'monthly',
    nextDate: nextDate || new Date(),
    description: description || '',
  });
  res.json(item);
});

router.get('/reminders', async (req, res) => {
  res.json(await Reminder.find({ user: req.userId, completed: false }).sort({ dueDate: 1 }));
});

router.post('/reminders', async (req, res) => {
  try {
    const { title, kind, amount, dueDate, repeat, notes } = req.body;
    if (!title || !dueDate || !Number.isFinite(Number(amount ?? 0)) || Number(amount ?? 0) < 0) {
      return res.status(400).json({ message: 'A title, due date, and valid amount are required.' });
    }
    const reminder = await Reminder.create({ user: req.userId, title, kind, amount: Number(amount || 0), dueDate, repeat, notes });
    res.json(reminder);
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
});

router.patch('/reminders/:id/complete', async (req, res) => {
  const reminder = await Reminder.findOne({ _id: req.params.id, user: req.userId, completed: false });
  if (!reminder) return res.status(404).json({ message: 'Reminder not found.' });
  if (reminder.repeat === 'none') {
    reminder.completed = true;
  } else {
    const next = new Date(reminder.dueDate);
    const day = next.getUTCDate();
    do {
      next.setUTCDate(1);
      if (reminder.repeat === 'yearly') next.setUTCFullYear(next.getUTCFullYear() + 1);
      else next.setUTCMonth(next.getUTCMonth() + 1);
      next.setUTCDate(Math.min(day, new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate()));
    } while (next <= new Date());
    reminder.dueDate = next;
  }
  await reminder.save();
  res.json(reminder);
});

router.delete('/reminders/:id', async (req, res) => {
  const result = await Reminder.deleteOne({ _id: req.params.id, user: req.userId });
  res.json({ ok: result.deletedCount > 0 });
});

router.get('/monthly-income', async (req, res) => {
  const month = req.query.month || new Date().toISOString().slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return res.status(400).json({ message: 'Month must be in YYYY-MM format.' });
  const record = await MonthlyIncome.findOne({ user: req.userId, month });
  res.json({ month, amount: record?.amount ?? 0, configured: Boolean(record) });
});

router.put('/monthly-income', async (req, res) => {
  const { month, amount } = req.body;
  const monthlyAmount = Number(amount);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '') || !Number.isFinite(monthlyAmount) || monthlyAmount < 0) {
    return res.status(400).json({ message: 'A valid month and non-negative income amount are required.' });
  }
  const record = await MonthlyIncome.findOneAndUpdate(
    { user: req.userId, month },
    { $set: { amount: monthlyAmount } },
    { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
  );
  res.json({ month: record.month, amount: record.amount, configured: true });
});

router.get('/report/summary', async (req, res) => {
  const { period, date } = req.query;
  if (period === 'week' || period === 'month') {
    const selectedDate = date ? new Date(`${date}T00:00:00.000Z`) : new Date();
    if (Number.isNaN(selectedDate.getTime())) return res.status(400).json({ message: 'Invalid report date.' });
    const start = new Date(selectedDate);
    if (period === 'week') {
      start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
    } else {
      start.setUTCDate(1);
    }
    start.setUTCHours(0, 0, 0, 0);
    const end = new Date(start);
    if (period === 'week') end.setUTCDate(end.getUTCDate() + 7);
    else end.setUTCMonth(end.getUTCMonth() + 1);
    const rawTransactions = await Transaction.find({ user: req.userId, date: { $gte: start, $lt: end } }).sort({ date: 1 });
    const transactions = await applyMonthlyIncome(req.userId, rawTransactions, start, end);
    const totals = transactions.reduce((result, transaction) => {
      result[transaction.type] += Number(transaction.amount || 0);
      return result;
    }, { income: 0, expense: 0 });
    return res.json({
      period,
      start: start.toISOString(),
      end: end.toISOString(),
      income: totals.income,
      expense: totals.expense,
      savings: totals.income - totals.expense,
      transactions,
    });
  }

  const year = Number(req.query.year || new Date().getFullYear());
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return res.status(400).json({ message: 'Invalid report year.' });
  const rawTransactions = await Transaction.find({
    user: req.userId,
    date: { $gte: new Date(Date.UTC(year, 0, 1)), $lt: new Date(Date.UTC(year + 1, 0, 1)) },
  });
  const transactions = await applyMonthlyIncome(req.userId, rawTransactions, new Date(Date.UTC(year, 0, 1)), new Date(Date.UTC(year + 1, 0, 1)));
  const monthly = Array.from({ length: 12 }, (_, index) => ({ month: `${year}-${String(index + 1).padStart(2, '0')}`, income: 0, expense: 0 }));
  for (const transaction of transactions) {
    const monthIndex = new Date(transaction.date).getMonth();
    monthly[monthIndex][transaction.type] += Number(transaction.amount || 0);
  }
  const income = monthly.reduce((sum, month) => sum + month.income, 0);
  const expense = monthly.reduce((sum, month) => sum + month.expense, 0);
  res.json({ year, income, expense, savings: income - expense, monthly });
});

// ---- monthly statement PDF (?month=YYYY-MM) ----
router.get('/report/pdf', async (req, res) => {
  const user = await User.findById(req.userId);
  const q = { user: req.userId };
  const { month, week } = req.query;
  let reportStart = new Date(1900, 0, 1);
  let reportEnd = new Date(2200, 0, 1);
  if (month) {
    const [y, m] = month.split('-').map(Number);
    reportStart = new Date(Date.UTC(y, m - 1, 1));
    reportEnd = new Date(Date.UTC(y, m, 1));
    q.date = { $gte: reportStart, $lt: reportEnd };
  } else if (week) {
    const selectedDate = new Date(`${week}T00:00:00.000Z`);
    if (Number.isNaN(selectedDate.getTime())) return res.status(400).json({ message: 'Invalid report date.' });
    reportStart = new Date(selectedDate);
    reportStart.setUTCDate(reportStart.getUTCDate() - ((reportStart.getUTCDay() + 6) % 7));
    reportStart.setUTCHours(0, 0, 0, 0);
    reportEnd = new Date(reportStart);
    reportEnd.setUTCDate(reportEnd.getUTCDate() + 7);
    q.date = { $gte: reportStart, $lt: reportEnd };
  } else if (req.query.year) {
    const year = Number(req.query.year);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) return res.status(400).json({ message: 'Invalid report year.' });
    reportStart = new Date(Date.UTC(year, 0, 1));
    reportEnd = new Date(Date.UTC(year + 1, 0, 1));
    q.date = { $gte: reportStart, $lt: reportEnd };
  }
  const rawList = await Transaction.find(q).sort({ date: 1 });
  const list = await applyMonthlyIncome(req.userId, rawList, reportStart, reportEnd);
  const periodLabel = month || (week ? `week-of-${week}` : req.query.year || '(all time)');
  const doc = startPdf(res, `statement-${periodLabel}.pdf`);
  header(doc, `Statement ${periodLabel}`, user);

  let income = 0, expense = 0;
  doc.fontSize(10).fillColor('#64748b');
  const head = doc.y;
  doc.text('Date', 50, head).text('Category', 130, head).text('Type', 260, head).text('Amount', 400, head, { width: 145, align: 'right' });
  doc.moveDown().fillColor('#0f172a');
  list.forEach((t) => {
    if (doc.y > 720) doc.addPage();
    const y = doc.y;
    doc.text(fmt(t.date), 50, y).text(t.category, 130, y, { width: 120 }).text(t.type, 260, y)
       .text((t.type === 'expense' ? '-' : '+') + inr(t.amount), 400, y, { width: 145, align: 'right' });
    doc.moveDown(0.5);
    t.type === 'income' ? (income += t.amount) : (expense += t.amount);
  });
  doc.moveDown().fontSize(12);
  doc.text(`Total income: ${inr(income)}`, 50, doc.y, { align: 'right' });
  doc.text(`Total expense: ${inr(expense)}`, { align: 'right' });
  doc.fontSize(14).text(`Balance: ${inr(income - expense)}`, { align: 'right' });
  doc.end();
});

// ---- single invoice PDF ----
router.get('/:id/invoice', async (req, res) => {
  const t = await Transaction.findOne({ _id: req.params.id, user: req.userId });
  if (!t) return res.status(404).json({ message: 'Not found' });
  const user = await User.findById(req.userId);
  const no = 'INV-' + String(t._id).slice(-8).toUpperCase();
  const doc = startPdf(res, `${no}.pdf`);
  header(doc, `Invoice ${no}`, user);
  doc.fontSize(12);
  doc.text(`Date: ${fmt(t.date)}`);
  doc.text(`Type: ${t.type}`);
  doc.text(`Category: ${t.category}`);
  doc.text(`Description: ${t.description || '-'}`);
  doc.moveDown(2).fontSize(18).text(`Total: ${inr(t.amount)}`, { align: 'right' });
  doc.end();
});

module.exports = router;
