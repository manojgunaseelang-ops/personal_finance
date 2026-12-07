const mongoose = require('mongoose');

module.exports = mongoose.model('Reminder', new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  title: { type: String, required: true, trim: true },
  kind: { type: String, enum: ['electricity', 'water', 'gas', 'mobile', 'dth', 'broadband', 'emi', 'rent', 'subscription', 'other'], default: 'other' },
  amount: { type: Number, default: 0, min: 0 },
  dueDate: { type: Date, required: true },
  pushSentFor: { type: Date, default: null },
  repeat: { type: String, enum: ['none', 'monthly', 'yearly'], default: 'none' },
  notes: { type: String, default: '' },
  completed: { type: Boolean, default: false },
}, { timestamps: true }));