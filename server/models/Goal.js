const mongoose = require('mongoose');

module.exports = mongoose.model('Goal', new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  name: { type: String, required: true, trim: true },
  target: { type: Number, required: true, min: 0 },
  saved: { type: Number, default: 0, min: 0 },
  deadline: { type: Date },
  timeZone: { type: String, default: 'UTC' },
  lastReminderMonth: { type: String, default: '' },
  lastReminderAt: { type: Date, default: null },
  icon: { type: String, default: '🎯' },
  planMonths: { type: Number, enum: [6, 12], default: 12 },
  contributionRate: { type: Number, min: 0.01, max: 100, default: 8.33 },
  lastContributionMonth: { type: String, default: '' },
  planStartDate: { type: Date, default: null },
  completedAt: { type: Date, default: null },
  planEndedAt: { type: Date, default: null },
  lastContributionMessage: { type: String, default: '' },
  lastContributionAt: { type: Date, default: null },
}, { timestamps: true }));
