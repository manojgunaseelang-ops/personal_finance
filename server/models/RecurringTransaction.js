const mongoose = require('mongoose');

module.exports = mongoose.model('RecurringTransaction', new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  title: { type: String, required: true, trim: true },
  type: { type: String, enum: ['income', 'expense'], required: true },
  amount: { type: Number, required: true, min: 0 },
  category: { type: String, required: true, trim: true },
  interval: { type: String, enum: ['monthly', 'weekly', 'yearly'], default: 'monthly' },
  nextDate: { type: Date, required: true },
  active: { type: Boolean, default: true },
  description: { type: String, default: '' },
}, { timestamps: true }));
