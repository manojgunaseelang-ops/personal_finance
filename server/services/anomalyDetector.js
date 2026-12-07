const Transaction = require('../models/Transaction');
const { normalizeMerchant } = require('./learningCategorizer');
const { getAI } = require('./geminiParser');
const { GEMINI_MODEL } = require('../config/ai');

function calculateMedian(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Detects financial anomalies for a given user.
 * Returns array of { id, type, severity ('info'|'warning'|'critical'), title, message, transactionId?, category?, amount }
 */
async function detectAnomalies(userId) {
  if (!userId) return [];

  const allTransactions = await Transaction.find({ user: userId }).sort({ date: -1 }).lean();
  const expenses = allTransactions.filter((t) => t.type === 'expense');

  if (expenses.length < 3) return [];

  const now = new Date();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 3600 * 1000);
  const anomalies = [];

  // --- 1. Unusual Amount (Mean + 2*StdDev in category over prior 90 days) ---
  const recentExpenses = expenses.filter((t) => new Date(t.date) >= thirtyDaysAgo);

  for (const t of recentExpenses) {
    const tDate = new Date(t.date);
    const ninetyDaysPrior = new Date(tDate.getTime() - 90 * 24 * 3600 * 1000);

    const priorCategoryExpenses = expenses.filter(
      (p) => p._id.toString() !== t._id.toString() &&
             p.category === t.category &&
             new Date(p.date) >= ninetyDaysPrior &&
             new Date(p.date) < tDate
    );

    if (priorCategoryExpenses.length >= 5) {
      const amounts = priorCategoryExpenses.map((p) => Number(p.amount) || 0);
      const mean = amounts.reduce((a, b) => a + b, 0) / amounts.length;
      const variance = amounts.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / amounts.length;
      const stdDev = Math.sqrt(variance);

      if (t.amount > mean + 2 * stdDev && t.amount > 1.5 * mean) {
        const isCritical = t.amount > mean + 3 * stdDev;
        anomalies.push({
          id: `unusual-${t._id}`,
          type: 'unusual-amount',
          severity: isCritical ? 'critical' : 'warning',
          title: isCritical ? 'Unusually high expense' : 'Unusual spending amount',
          message: `₹${Number(t.amount).toLocaleString('en-IN')} on ${t.description || t.category} is unusually high compared to your typical ${t.category} spend (avg ₹${Math.round(mean).toLocaleString('en-IN')}).`,
          transactionId: t._id,
          category: t.category,
          amount: t.amount,
          date: t.date,
        });
      }
    }
  }

  // --- 2. Possible Duplicate (Same amount, same merchant, within 24 hours) ---
  const seenPairs = new Set();
  for (let i = 0; i < recentExpenses.length; i++) {
    for (let j = i + 1; j < recentExpenses.length; j++) {
      const a = recentExpenses[i];
      const b = recentExpenses[j];

      if (Math.abs(Number(a.amount) - Number(b.amount)) < 0.01) {
        const timeDiff = Math.abs(new Date(a.date).getTime() - new Date(b.date).getTime());
        if (timeDiff <= 24 * 3600 * 1000) {
          const merchantA = normalizeMerchant(a.description || a.category);
          const merchantB = normalizeMerchant(b.description || b.category);

          if (merchantA && merchantA === merchantB) {
            const pairKey = [a._id.toString(), b._id.toString()].sort().join('_');
            if (!seenPairs.has(pairKey)) {
              seenPairs.add(pairKey);
              anomalies.push({
                id: `duplicate-${pairKey}`,
                type: 'duplicate-charge',
                severity: 'warning',
                title: 'Possible duplicate charge',
                message: `Two identical charges of ₹${Number(a.amount).toLocaleString('en-IN')} for "${a.description || merchantA}" detected within 24 hours.`,
                transactionId: a._id,
                category: a.category,
                amount: a.amount,
                date: a.date,
              });
            }
          }
        }
      }
    }
  }

  // --- 3. Category Spike (>40% above 3-month average) ---
  const currentMonthKey = now.toISOString().slice(0, 7);
  const priorMonthKeys = [];
  for (let m = 1; m <= 3; m++) {
    const d = new Date(now.getFullYear(), now.getMonth() - m, 1);
    priorMonthKeys.push(d.toISOString().slice(0, 7));
  }

  const categorySpendCurrent = {};
  const categorySpendPrior = {};

  for (const t of expenses) {
    const mKey = new Date(t.date).toISOString().slice(0, 7);
    if (mKey === currentMonthKey) {
      categorySpendCurrent[t.category] = (categorySpendCurrent[t.category] || 0) + Number(t.amount);
    } else if (priorMonthKeys.includes(mKey)) {
      categorySpendPrior[t.category] = categorySpendPrior[t.category] || {};
      categorySpendPrior[t.category][mKey] = (categorySpendPrior[t.category][mKey] || 0) + Number(t.amount);
    }
  }

  for (const [category, currentSpent] of Object.entries(categorySpendCurrent)) {
    const priorMonthsData = categorySpendPrior[category] ? Object.values(categorySpendPrior[category]) : [];
    if (priorMonthsData.length >= 1) {
      const priorAvg = priorMonthsData.reduce((a, b) => a + b, 0) / Math.max(1, priorMonthsData.length);
      if (priorAvg > 500 && currentSpent > priorAvg * 1.4) {
        const pctOver = Math.round(((currentSpent - priorAvg) / priorAvg) * 100);
        anomalies.push({
          id: `spike-${category}-${currentMonthKey}`,
          type: 'category-spike',
          severity: 'warning',
          title: `${category} spending spike`,
          message: `${category} spending this month (₹${Math.round(currentSpent).toLocaleString('en-IN')}) is ${pctOver}% higher than your 3-month average of ₹${Math.round(priorAvg).toLocaleString('en-IN')}.`,
          category,
          amount: currentSpent,
        });
      }
    }
  }

  // --- 4. New Large Merchant (First-ever transaction with merchant > 3x median expense) ---
  const allAmounts = expenses.map((t) => Number(t.amount) || 0);
  const medianExpense = calculateMedian(allAmounts);

  for (const t of recentExpenses) {
    const merchant = normalizeMerchant(t.description);
    if (merchant && merchant.length > 2 && t.amount > medianExpense * 3 && t.amount >= 1500) {
      const previousWithMerchant = expenses.filter(
        (p) => p._id.toString() !== t._id.toString() &&
               new Date(p.date) < new Date(t.date) &&
               normalizeMerchant(p.description) === merchant
      );

      if (previousWithMerchant.length === 0) {
        // First ever transaction with this merchant
        anomalies.push({
          id: `new-merchant-${t._id}`,
          type: 'new-large-merchant',
          severity: 'info',
          title: 'New large merchant purchase',
          message: `First recorded purchase with "${t.description || merchant}" for ₹${Number(t.amount).toLocaleString('en-IN')}, well above your median transaction of ₹${Math.round(medianExpense).toLocaleString('en-IN')}.`,
          transactionId: t._id,
          category: t.category,
          amount: t.amount,
          date: t.date,
        });
      }
    }
  }

  // Deduplicate and limit to top anomalies
  const uniqueMap = new Map();
  for (const a of anomalies) {
    if (!uniqueMap.has(a.id)) uniqueMap.set(a.id, a);
  }
  const topAnomalies = Array.from(uniqueMap.values()).slice(0, 6);

  // Optional Gemini Step: Friendly one-sentence explanations
  const genAI = getAI();
  if (genAI && topAnomalies.length > 0) {
    try {
      const prompt = [
        'You are a friendly personal finance advisor.',
        'Given these detected financial anomalies, write a helpful, friendly 1-sentence message for each to inform the user.',
        'Input anomalies JSON:',
        JSON.stringify(topAnomalies.map((a) => ({ id: a.id, title: a.title, message: a.message, amount: a.amount, category: a.category }))),
        'Return JSON: [{"id": string, "friendlyMessage": string}]',
      ].join('\n');

      const response = await genAI.models.generateContent({
        model: GEMINI_MODEL,
        contents: prompt,
        config: { responseMimeType: 'application/json' },
      });

      const parsed = JSON.parse(response.text.trim());
      if (Array.isArray(parsed)) {
        const msgMap = new Map(parsed.map((item) => [item.id, item.friendlyMessage]));
        for (const a of topAnomalies) {
          if (msgMap.has(a.id) && msgMap.get(a.id)) {
            a.message = msgMap.get(a.id);
          }
        }
      }
    } catch {
      // Fallback: Keep templated messages
    }
  }

  return topAnomalies;
}

module.exports = {
  detectAnomalies,
};
