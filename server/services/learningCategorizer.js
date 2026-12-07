const CategoryRule = require('../models/CategoryRule');

const NOISE_WORDS = new Set([
  'order', 'paid', 'payment', 'to', 'at', 'for', 'via', 'txn', 'transfer', 'sent',
  'bill', 'inr', 'rs', 'from', 'purchase', 'card', 'upi', 'ac', 'acct', 'dear',
  'customer', 'ref', 'vpa', 'online', 'store', 'pvt', 'ltd', 'limited', 'pos', 'debit', 'credit'
]);

/**
 * Normalizes description: lowercase, strip digits, UPI/ref IDs, punctuation, noise words,
 * and extracts first 2-3 meaningful tokens.
 */
function normalizeMerchant(description) {
  if (!description || typeof description !== 'string') return '';

  let clean = description
    .toLowerCase()
    .replace(/(?:upi\s*ref|ref\s*no|txn\s*id|vpa)[\s:]*[a-z0-9_-]+/gi, ' ')
    .replace(/[a-z0-9._%+-]+@[a-z0-9.-]+/gi, ' ') // email / VPA handle like name@icici
    .replace(/\b\d+\b/g, ' ') // standalone numbers
    .replace(/[^a-z\s]/g, ' ') // punctuation & symbols
    .replace(/\s+/g, ' ')
    .trim();

  const tokens = clean.split(' ').filter((t) => t.length > 1 && !NOISE_WORDS.has(t));
  if (!tokens.length) return '';

  return tokens.slice(0, 3).join(' ');
}

/**
 * Upserts a CategoryRule for the user, increments hits and updates lastUsed.
 */
async function learn(userId, description, category) {
  if (!userId || !category) return null;
  const merchantKey = normalizeMerchant(description);
  if (!merchantKey) return null;

  try {
    return await CategoryRule.findOneAndUpdate(
      { user: userId, merchantKey },
      {
        $inc: { hits: 1 },
        $set: { category: String(category).trim(), lastUsed: new Date() },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  } catch (err) {
    console.warn('Failed to learn category rule:', err.message);
    return null;
  }
}

/**
 * Predicts category from learned CategoryRule if exists.
 * Confidence = min(0.5 + 0.1 * hits, 0.98)
 */
async function predict(userId, description) {
  if (!userId) return null;
  const merchantKey = normalizeMerchant(description);
  if (!merchantKey) return null;

  try {
    const rule = await CategoryRule.findOne({ user: userId, merchantKey }).lean();
    if (!rule) return null;

    const confidence = Math.min(0.5 + 0.1 * (rule.hits || 1), 0.98);
    return {
      category: rule.category,
      confidence: Number(confidence.toFixed(2)),
      source: 'learned',
      hits: rule.hits,
    };
  } catch (err) {
    console.warn('Prediction lookup error:', err.message);
    return null;
  }
}

/**
 * Retrieves the user's most recent rules for few-shot prompting.
 */
async function getRecentExamples(userId, limit = 10) {
  if (!userId) return [];
  try {
    return await CategoryRule.find({ user: userId })
      .sort({ lastUsed: -1 })
      .limit(limit)
      .select('merchantKey category')
      .lean();
  } catch {
    return [];
  }
}

module.exports = {
  normalizeMerchant,
  learn,
  predict,
  getRecentExamples,
};
