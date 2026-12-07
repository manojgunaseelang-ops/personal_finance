const mongoose = require('mongoose');
module.exports = mongoose.model('Transaction', new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  type: { type: String, enum: ['income', 'expense'], required: true },
  amount: { type: Number, required: true, min: 0 },
  category: { type: String, required: true, trim: true },
  description: { type: String, default: '' },
  date: { type: Date, default: Date.now },
  relatedUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  goalContributionKey: { type: String, unique: true, sparse: true },
}, { timestamps: true }));
