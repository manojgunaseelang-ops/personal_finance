const { GoogleGenAI } = require('@google/genai');
const { GEMINI_MODEL } = require('../config/ai');

let ai;
function getAI() {
  if (!ai && process.env.GEMINI_API_KEY) {
    ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  }
  return ai;
}

const VALID_CATEGORIES = ['Food', 'Travel', 'Rent', 'Shopping', 'Bills', 'Health', 'Education', 'Entertainment', 'Salary', 'Investment', 'Other'];

function cleanCategory(cat) {
  if (!cat) return 'Other';
  const match = VALID_CATEGORIES.find((c) => c.toLowerCase() === String(cat).toLowerCase().trim());
  return match || 'Other';
}

function normalizeDate(d) {
  if (!d) return new Date().toISOString().slice(0, 10);
  const parsed = new Date(d);
  if (!isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

// ---- Rule-based Fallbacks (Always available even if AI is offline) ----
function fallbackParseText(text) {
  const lower = text.toLowerCase();
  const amountMatch = text.match(/(?:INR|Rs\.?|₹|\$)\s*([\d,]+(?:\.\d{1,2})?)/i) ||
                      text.match(/([\d,]+(?:\.\d{1,2})?)\s*(?:INR|Rs\.?|₹|\$)/i) ||
                      text.match(/\b([\d,]+(?:\.\d{1,2})?)\b/);
  const amount = amountMatch ? Number(amountMatch[1].replace(/,/g, '')) : 0;
  const isIncome = /credited|received|deposit|salary|earned|income|refund/i.test(lower);

  let category = 'Other';
  if (/grocery|restaurant|food|swiggy|zomato|coffee|starbucks|lunch|dinner|breakfast|snack|burger|pizza/i.test(lower)) category = 'Food';
  else if (/uber|ola|fuel|petrol|diesel|metro|cab|taxi|flight|train|bus|travel|toll/i.test(lower)) category = 'Travel';
  else if (/rent|landlord|flat|apartment/i.test(lower)) category = 'Rent';
  else if (/electric|water|bill|emi|loan|recharge|wifi|broadband|dth/i.test(lower)) category = 'Bills';
  else if (/amazon|flipkart|myntra|shopping|cloth|shoes|zara|h&m/i.test(lower)) category = 'Shopping';
  else if (/hospital|clinic|doctor|pharmacy|medicine|health|dentist/i.test(lower)) category = 'Health';
  else if (/school|college|tuition|course|book|fee|education|udemy/i.test(lower)) category = 'Education';
  else if (/movie|cinema|netflix|spotify|prime|game|concert|entertainment/i.test(lower)) category = 'Entertainment';
  else if (isIncome && /salary|payroll|stipend/i.test(lower)) category = 'Salary';

  let date = new Date().toISOString().slice(0, 10);
  if (/yesterday/i.test(lower)) {
    const y = new Date();
    y.setDate(y.getDate() - 1);
    date = y.toISOString().slice(0, 10);
  }

  return {
    type: isIncome ? 'income' : 'expense',
    amount: isNaN(amount) ? 0 : amount,
    category,
    description: text.trim().slice(0, 120),
    date,
  };
}

function fallbackParseSms(text) {
  // Try splitting multiple SMS messages if separated by double newlines or common delimiters
  const rawMessages = text.split(/\n{2,}|\r\n\r\n|(?=Dear (?:Customer|UPI|Cardmember)|A\/c|Acct|Txn|ALERT:)/i).filter((s) => s.trim().length > 10);
  const chunks = rawMessages.length > 0 ? rawMessages : [text];

  const results = [];
  for (const chunk of chunks) {
    const parsed = fallbackParseText(chunk);
    if (parsed.amount > 0) {
      // Extract merchant or VPA if possible
      const vpaMatch = chunk.match(/(?:to|vpa|at|info)\s+([A-Za-z0-9._\s-]{2,30})(?:\s+on|\s+ref|\s+avail|\.|\n|$)/i);
      const merchant = vpaMatch ? vpaMatch[1].trim() : '';
      results.push({
        type: parsed.type,
        amount: parsed.amount,
        category: parsed.category,
        description: merchant ? `${parsed.type === 'expense' ? 'Paid to' : 'From'} ${merchant}` : parsed.description,
        date: parsed.date,
        raw: chunk.trim().slice(0, 200),
      });
    }
  }
  return results.length > 0 ? results : [fallbackParseText(text)];
}

// ---- Gemini AI Parsers ----

/**
 * Parses natural language input (e.g. "Paid ₹650 for lunch at Swiggy yesterday")
 */
async function parseNaturalLanguage(text) {
  const genAI = getAI();
  if (!genAI) {
    return { ...fallbackParseText(text), provider: 'fallback' };
  }

  const today = new Date().toISOString().slice(0, 10);
  const prompt = [
    `You are a personal finance assistant. Current Date: ${today}.`,
    `Analyze the user's transaction statement: "${text}"`,
    `Allowed categories: ${VALID_CATEGORIES.join(', ')}.`,
    'Extract the transaction details into valid JSON format with these exact keys:',
    '- "type": "expense" or "income"',
    '- "amount": positive numeric amount (number, no currency symbols)',
    '- "category": best matching category from allowed categories',
    '- "description": concise description or merchant name (string)',
    '- "date": ISO format "YYYY-MM-DD" (calculate relative dates like "yesterday", "last Friday", etc. relative to current date).',
    'Return ONLY the JSON object.',
  ].join('\n');

  try {
    const response = await genAI.models.generateContent({
      model: GEMINI_MODEL,
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
      },
    });

    const parsed = JSON.parse(response.text.trim());
    return {
      type: parsed.type === 'income' ? 'income' : 'expense',
      amount: Math.abs(Number(parsed.amount) || 0),
      category: cleanCategory(parsed.category),
      description: String(parsed.description || text).trim().slice(0, 140),
      date: normalizeDate(parsed.date),
      provider: 'gemini',
    };
  } catch (err) {
    console.warn('Gemini natural language parsing failed, using fallback:', err.message);
    return { ...fallbackParseText(text), provider: 'fallback' };
  }
}

/**
 * Parses receipt/invoice or UPI screenshot image
 */
async function parseReceiptImage({ base64Data, mimeType }) {
  const genAI = getAI();
  if (!genAI) {
    throw new Error('Gemini API is not configured on the server.');
  }

  const today = new Date().toISOString().slice(0, 10);
  const prompt = [
    `You are a financial OCR assistant. Today's date is ${today}.`,
    `Allowed categories: ${VALID_CATEGORIES.join(', ')}.`,
    'Analyze this image of a receipt, invoice, restaurant bill, or payment screenshot (e.g. UPI, Google Pay, PhonePe, Paytm, Bank alert).',
    'Extract the transaction into JSON with keys:',
    '- "type": "expense" or "income" (default "expense" unless money was received)',
    '- "amount": total final payable amount (number)',
    '- "category": best matching category from allowed categories',
    '- "merchant": name of vendor / store / recipient / sender (string)',
    '- "description": clear summary e.g. "Lunch at Starbucks" or "Electricity bill payment"',
    '- "date": ISO date "YYYY-MM-DD" if printed on receipt, otherwise today\'s date',
    'Return ONLY the JSON object.',
  ].join('\n');

  try {
    const response = await genAI.models.generateContent({
      model: GEMINI_MODEL,
      contents: [
        {
          role: 'user',
          parts: [
            { text: prompt },
            {
              inlineData: {
                data: base64Data,
                mimeType: mimeType || 'image/jpeg',
              },
            },
          ],
        },
      ],
      config: {
        responseMimeType: 'application/json',
      },
    });

    const parsed = JSON.parse(response.text.trim());
    return {
      type: parsed.type === 'income' ? 'income' : 'expense',
      amount: Math.abs(Number(parsed.amount) || 0),
      category: cleanCategory(parsed.category),
      merchant: parsed.merchant || '',
      description: String(parsed.description || parsed.merchant || 'Receipt transaction').trim().slice(0, 140),
      date: normalizeDate(parsed.date),
      provider: 'gemini',
    };
  } catch (err) {
    console.error('Gemini Receipt OCR failed:', err.message);
    throw new Error(`Receipt analysis failed: ${err.message}`);
  }
}

/**
 * Parses one or multiple bank SMS / UPI notifications
 */
async function parseBankSms(text) {
  const genAI = getAI();
  if (!genAI) {
    return { transactions: fallbackParseSms(text), provider: 'fallback' };
  }

  const today = new Date().toISOString().slice(0, 10);
  const prompt = [
    `You are a financial parser specialized in Indian and global banking SMS, UPI, credit card, and debit transaction notifications. Today's date is ${today}.`,
    `Allowed categories: ${VALID_CATEGORIES.join(', ')}.`,
    'Analyze the provided SMS text. If the text contains MULTIPLE messages or transactions, extract each one separately into a JSON array.',
    'For each transaction, provide:',
    '- "type": "expense" (for debited, spent, paid, sent, charged) or "income" (for credited, received, deposited, salary, refund)',
    '- "amount": positive numeric amount (number)',
    '- "category": best category from allowed categories',
    '- "description": clean summary including merchant or recipient name (e.g. "Swiggy UPI", "HDFC Card at Amazon", "Salary from XYZ Corp")',
    '- "date": ISO date "YYYY-MM-DD" if mentioned in the SMS (e.g. "21-OCT-26", "23/10"), otherwise today\'s date',
    '- "account": masked account or card if mentioned (e.g. "A/C **1234")',
    'Text to analyze:',
    text,
    'Return JSON with key "transactions" containing the list of extracted transactions.',
  ].join('\n');

  try {
    const response = await genAI.models.generateContent({
      model: GEMINI_MODEL,
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
      },
    });

    const parsed = JSON.parse(response.text.trim());
    const list = Array.isArray(parsed.transactions) ? parsed.transactions : (Array.isArray(parsed) ? parsed : [parsed]);
    const cleaned = list.map((item) => ({
      type: item.type === 'income' ? 'income' : 'expense',
      amount: Math.abs(Number(item.amount) || 0),
      category: cleanCategory(item.category),
      description: String(item.description || 'Imported Transaction').trim().slice(0, 140),
      date: normalizeDate(item.date),
      account: item.account || '',
    })).filter((item) => item.amount > 0);

    return {
      transactions: cleaned.length > 0 ? cleaned : fallbackParseSms(text),
      provider: 'gemini',
    };
  } catch (err) {
    console.warn('Gemini SMS parsing failed, using fallback:', err.message);
    return { transactions: fallbackParseSms(text), provider: 'fallback' };
  }
}

/**
 * Suggests the best category given a transaction description.
 * Checks: (1) learned rule if confidence >= 0.8, (2) Gemini with few-shot user examples, (3) regex fallback.
 */
async function suggestCategory(description, options = {}) {
  const fallback = fallbackParseText(description).category;
  const { userId, recentExamples = [] } = options;

  if (userId) {
    const { predict } = require('./learningCategorizer');
    const learned = await predict(userId, description);
    if (learned && learned.confidence >= 0.8) {
      return { category: cleanCategory(learned.category), confidence: learned.confidence, source: 'learned' };
    }
  }

  const genAI = getAI();
  if (!genAI || !description || description.trim().length < 2) {
    return { category: fallback, confidence: 0.65, source: 'fallback' };
  }

  const examplesPrompt = recentExamples.length > 0
    ? `User's previously saved preferences:\n${recentExamples.map((e) => `- "${e.merchantKey}" -> ${e.category}`).join('\n')}\n`
    : '';

  const prompt = [
    `Allowed categories: ${VALID_CATEGORIES.join(', ')}.`,
    examplesPrompt,
    `For the transaction description "${description}", select the single most appropriate category from the allowed list.`,
    'Return JSON: {"category": string}',
  ].filter(Boolean).join('\n');

  try {
    const response = await genAI.models.generateContent({
      model: GEMINI_MODEL,
      contents: prompt,
      config: { responseMimeType: 'application/json' },
    });
    const parsed = JSON.parse(response.text.trim());
    return { category: cleanCategory(parsed.category), confidence: 0.88, source: 'gemini' };
  } catch {
    return { category: fallback, confidence: 0.65, source: 'fallback' };
  }
}

module.exports = {
  VALID_CATEGORIES,
  cleanCategory,
  getAI,
  parseNaturalLanguage,
  parseReceiptImage,
  parseBankSms,
  suggestCategory,
};
