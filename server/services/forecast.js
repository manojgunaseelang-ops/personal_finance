const Transaction = require('../models/Transaction');
const Budget = require('../models/Budget');
const MonthlyIncome = require('../models/MonthlyIncome');
const RecurringTransaction = require('../models/RecurringTransaction');
const Reminder = require('../models/Reminder');
const { getAI } = require('./geminiParser');
const { GEMINI_MODEL } = require('../config/ai');

/**
 * Computes end-of-month spending forecast for a user.
 * Returns: {
 *   month,
 *   spentSoFar,
 *   projectedTotal,
 *   projectedIncome,
 *   projectedBalance,
 *   byCategory: [{ category, spent, projected, budget, willExceed, projectedOverrun, breachDate }],
 *   dailySeries: [{ day, date, actual, projected }],
 *   coaching
 * }
 */
async function forecastMonth(userId) {
  if (!userId) return null;

  const now = new Date();
  const year = now.getFullYear();
  const monthIdx = now.getMonth();
  const currentMonthKey = `${year}-${String(monthIdx + 1).padStart(2, '0')}`;
  const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();
  const currentDay = Math.min(now.getDate(), daysInMonth);
  const remainingDays = Math.max(0, daysInMonth - currentDay);

  const startOfMonth = new Date(Date.UTC(year, monthIdx, 1, 0, 0, 0));
  const endOfMonth = new Date(Date.UTC(year, monthIdx + 1, 0, 23, 59, 59));

  const [
    allTransactions,
    budgets,
    monthlyTarget,
    recurring,
    reminders
  ] = await Promise.all([
    Transaction.find({ user: userId }).sort({ date: 1 }).lean(),
    Budget.find({ user: userId, month: currentMonthKey }).lean(),
    MonthlyIncome.findOne({ user: userId, month: currentMonthKey }).lean(),
    RecurringTransaction.find({ user: userId, active: true }).lean(),
    Reminder.find({ user: userId, isCompleted: false }).lean(),
  ]);

  const expenses = allTransactions.filter((t) => t.type === 'expense');
  const incomes = allTransactions.filter((t) => t.type === 'income');

  // Month-to-date expenses
  const currentMonthExpenses = expenses.filter((t) => {
    const d = new Date(t.date);
    return d >= startOfMonth && d <= endOfMonth;
  });

  const spentSoFar = currentMonthExpenses.reduce((sum, t) => sum + Number(t.amount || 0), 0);

  // Month-to-date income
  const currentMonthRecordedIncome = incomes
    .filter((t) => {
      const d = new Date(t.date);
      return d >= startOfMonth && d <= endOfMonth;
    })
    .reduce((sum, t) => sum + Number(t.amount || 0), 0);

  // Calculate 14-day and 90-day daily averages
  const fourteenDaysAgo = new Date(now.getTime() - 14 * 864e5);
  const ninetyDaysAgo = new Date(now.getTime() - 90 * 864e5);

  const expensesLast14 = expenses.filter((t) => new Date(t.date) >= fourteenDaysAgo && new Date(t.date) <= now);
  const expensesLast90 = expenses.filter((t) => new Date(t.date) >= ninetyDaysAgo && new Date(t.date) <= now);

  const sum14 = expensesLast14.reduce((s, t) => s + Number(t.amount || 0), 0);
  const sum90 = expensesLast90.reduce((s, t) => s + Number(t.amount || 0), 0);

  const dailyAvg14 = sum14 / 14;
  const dailyAvg90 = expensesLast90.length > 0 ? sum90 / 90 : dailyAvg14;
  const weightedOverallDaily = dailyAvg14 > 0 ? (dailyAvg14 * 0.7 + dailyAvg90 * 0.3) : (spentSoFar / Math.max(1, currentDay));

  // Category breakdown
  const categorySpentMap = {};
  const category14Map = {};
  const category90Map = {};

  for (const t of currentMonthExpenses) {
    categorySpentMap[t.category] = (categorySpentMap[t.category] || 0) + Number(t.amount || 0);
  }
  for (const t of expensesLast14) {
    category14Map[t.category] = (category14Map[t.category] || 0) + Number(t.amount || 0);
  }
  for (const t of expensesLast90) {
    category90Map[t.category] = (category90Map[t.category] || 0) + Number(t.amount || 0);
  }

  // Upcoming recurring expenses due before month end
  const upcomingRecurringByCategory = {};
  let upcomingRecurringTotal = 0;
  for (const r of recurring) {
    if (r.type === 'expense') {
      const rDate = new Date(r.nextDate);
      if (rDate > now && rDate <= endOfMonth) {
        upcomingRecurringByCategory[r.category] = (upcomingRecurringByCategory[r.category] || 0) + Number(r.amount || 0);
        upcomingRecurringTotal += Number(r.amount || 0);
      }
    }
  }

  // Upcoming unpaid reminders due before month end
  let upcomingRemindersTotal = 0;
  for (const rem of reminders) {
    if (rem.dueDate) {
      const remDate = new Date(rem.dueDate);
      if (remDate >= now && remDate <= endOfMonth && Number(rem.amount) > 0) {
        upcomingRemindersTotal += Number(rem.amount);
      }
    }
  }

  // Categories list
  const allCategoriesSet = new Set([
    ...Object.keys(categorySpentMap),
    ...budgets.map((b) => b.category),
  ]);

  const budgetMap = new Map(budgets.map((b) => [b.category, Number(b.limit || 0)]));
  const byCategory = [];
  let calculatedProjectedExpenses = spentSoFar;

  for (const cat of allCategoriesSet) {
    const spent = categorySpentMap[cat] || 0;
    const cat14 = (category14Map[cat] || 0) / 14;
    const cat90 = (category90Map[cat] || 0) / 90;
    const catDaily = cat14 > 0 ? (cat14 * 0.7 + cat90 * 0.3) : (spent / Math.max(1, currentDay));

    const upcomingRec = upcomingRecurringByCategory[cat] || 0;
    const projectedRemaining = (catDaily * remainingDays) + upcomingRec;
    const projected = Math.round(spent + projectedRemaining);

    const budget = budgetMap.get(cat) || 0;
    const willExceed = budget > 0 && projected > budget;
    const projectedOverrun = willExceed ? projected - budget : 0;

    let breachDate = null;
    if (willExceed) {
      if (spent >= budget) {
        breachDate = now.toISOString().slice(0, 10);
      } else if (catDaily > 0) {
        const daysToBreach = Math.ceil((budget - spent) / catDaily);
        const breachDay = Math.min(daysInMonth, currentDay + daysToBreach);
        breachDate = `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(breachDay).padStart(2, '0')}`;
      }
    }

    byCategory.push({
      category: cat,
      spent: Math.round(spent),
      projected,
      budget,
      willExceed,
      projectedOverrun,
      breachDate,
    });
  }

  byCategory.sort((a, b) => b.projectedOverrun - a.projectedOverrun || b.projected - a.projected);

  const projectedTotal = Math.round(
    spentSoFar + (weightedOverallDaily * remainingDays) + upcomingRecurringTotal + upcomingRemindersTotal
  );

  const projectedIncome = monthlyTarget?.amount ? Number(monthlyTarget.amount) : Math.max(currentMonthRecordedIncome, 0);
  const projectedBalance = projectedIncome - projectedTotal;

  // Build daily cumulative series for Recharts
  // Days 1..daysInMonth
  const dailySeries = [];
  const daySpendMap = {};
  for (const t of currentMonthExpenses) {
    const day = new Date(t.date).getDate();
    daySpendMap[day] = (daySpendMap[day] || 0) + Number(t.amount || 0);
  }

  let cumulativeActual = 0;
  for (let d = 1; d <= currentDay; d++) {
    cumulativeActual += (daySpendMap[d] || 0);
    const dateStr = `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    dailySeries.push({
      day: d,
      date: dateStr,
      actual: Math.round(cumulativeActual),
      projected: Math.round(cumulativeActual),
    });
  }

  let cumulativeProjected = cumulativeActual;
  for (let d = currentDay + 1; d <= daysInMonth; d++) {
    cumulativeProjected += weightedOverallDaily;
    const dateStr = `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    dailySeries.push({
      day: d,
      date: dateStr,
      actual: null, // solid line ends at currentDay
      projected: Math.round(cumulativeProjected),
    });
  }

  // Gemini Coaching Advice (with fallback)
  const exceededList = byCategory.filter((c) => c.willExceed);
  let coaching = '';

  if (exceededList.length > 0) {
    const topBreach = exceededList[0];
    const dailySavingNeeded = Math.round(topBreach.projectedOverrun / Math.max(1, remainingDays));
    coaching = `At your current pace, you are projected to exceed your ${topBreach.category} budget by ₹${topBreach.projectedOverrun.toLocaleString('en-IN')}${topBreach.breachDate ? ` around ${topBreach.breachDate}` : ''}. Reducing spend by ~₹${dailySavingNeeded.toLocaleString('en-IN')}/day will keep you on track.`;
  } else {
    coaching = `You are on track to stay within your budget this month. Maintaining your average daily pace of ₹${Math.round(weightedOverallDaily).toLocaleString('en-IN')} will leave you with a projected surplus.`;
  }

  const genAI = getAI();
  if (genAI && exceededList.length > 0) {
    try {
      const prompt = [
        'You are an encouraging personal finance coach.',
        `Current month spending data: Spent so far ₹${spentSoFar}, projected total ₹${projectedTotal}, budget alerts: ${JSON.stringify(exceededList.map((e) => ({ category: e.category, overrun: e.projectedOverrun, breachDate: e.breachDate })))}. Remaining days in month: ${remainingDays}.`,
        'Write ONE short, actionable coaching sentence (under 30 words) suggesting practical adjustments to stay on budget in INR (₹).',
      ].join('\n');

      const response = await genAI.models.generateContent({
        model: GEMINI_MODEL,
        contents: prompt,
      });
      const text = response.text?.trim();
      if (text) coaching = text;
    } catch {
      // Use fallback template
    }
  }

  return {
    month: currentMonthKey,
    spentSoFar: Math.round(spentSoFar),
    projectedTotal,
    projectedIncome,
    projectedBalance,
    byCategory,
    dailySeries,
    coaching,
  };
}

module.exports = {
  forecastMonth,
};
