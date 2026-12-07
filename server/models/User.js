const mongoose = require('mongoose');
module.exports = mongoose.model('User', new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true, lowercase: true },
  phone: { type: String, default: '' },
  password: { type: String, required: true },
  pinHash: { type: String, default: '' },
  pushSubscriptions: [{
    endpoint: { type: String, required: true },
    expirationTime: { type: Number, default: null },
    keys: {
      p256dh: { type: String, required: true },
      auth: { type: String, required: true },
    },
  }],
  otpHash: { type: String, default: '' },
  otpExpiresAt: { type: Date, default: null },
  otpSentAt: { type: Date, default: null },
  otpAttempts: { type: Number, default: 0 },
  resetPasswordTokenHash: { type: String, default: '' },
  resetPasswordExpiresAt: { type: Date, default: null },
  notifications: [{
    sender: String,
    senderEmail: String,
    amount: Number,
    message: String,
    createdAt: { type: Date, default: Date.now },
    seen: { type: Boolean, default: false },
  }],
}, { timestamps: true }));
