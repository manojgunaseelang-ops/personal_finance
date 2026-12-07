const mongoose = require('mongoose');

const CategoryRuleSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  },
  merchantKey: {
    type: String,
    required: true,
    trim: true,
    lowercase: true,
  },
  category: {
    type: String,
    required: true,
    trim: true,
  },
  hits: {
    type: Number,
    default: 1,
  },
  lastUsed: {
    type: Date,
    default: Date.now,
  },
}, { timestamps: true });

CategoryRuleSchema.index({ user: 1, merchantKey: 1 }, { unique: true });

module.exports = mongoose.model('CategoryRule', CategoryRuleSchema);
