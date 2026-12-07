const router = require('express').Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('node:crypto');
const nodemailer = require('nodemailer');
const User = require('../models/User');
const auth = require('../middleware/auth');
const webPush = require('web-push');

const sign = (u) => jwt.sign({ id: u._id }, process.env.JWT_SECRET, { expiresIn: '7d' });
const pub = (u) => ({ id: u._id, name: u.name, email: u.email, phone: u.phone || '', notifications: u.notifications || [] });
const validPin = (pin) => /^\d{4,8}$/.test(String(pin || ''));
const resetRequests = new Map();

function createMailTransporter() {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_SECURE } = process.env;
  if (!SMTP_HOST || !SMTP_PORT || !SMTP_USER || !SMTP_PASSWORD || !process.env.SMTP_FROM) return null;
  return nodemailer.createTransport({
    host: SMTP_HOST,
    port: Number(SMTP_PORT),
    secure: SMTP_SECURE === 'true' || Number(SMTP_PORT) === 465,
    auth: { user: SMTP_USER, pass: SMTP_PASSWORD },
  });
}

async function deliverOtp(phone, code) {
  const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER } = process.env;
  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN || !TWILIO_FROM_NUMBER) {
    if (process.env.NODE_ENV === 'production') {
      throw Object.assign(new Error('SMS delivery is not configured. Contact the administrator.'), { statusCode: 503 });
    }
    return false;
  }

  const credentials = Buffer.from(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`).toString('base64');
  const body = new URLSearchParams({
    To: phone,
    From: TWILIO_FROM_NUMBER,
    Body: `Your Finance Tracker login code is ${code}. It expires in 5 minutes.`,
  });
  const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${TWILIO_ACCOUNT_SID}/Messages.json`, {
    method: 'POST',
    headers: { Authorization: `Basic ${credentials}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!response.ok) {
    throw Object.assign(new Error('Could not deliver OTP by SMS. Check the SMS provider configuration and phone number.'), { statusCode: 502 });
  }
  return true;
}

async function verifyOrEnrollPin(user, pin) {
  if (!validPin(pin)) return false;
  if (user.pinHash) return bcrypt.compare(String(pin), user.pinHash);
  user.pinHash = await bcrypt.hash(String(pin), 10);
  await user.save();
  return true;
}

router.get('/security', auth, async (req, res) => {
  const user = await User.findById(req.userId).select('pinHash');
  res.json({ pinEnabled: Boolean(user?.pinHash) });
});

router.post('/pin', auth, async (req, res) => {
  const pin = String(req.body.pin || '');
  if (!/^\d{4,8}$/.test(pin)) return res.status(400).json({ message: 'PIN must contain 4 to 8 digits.' });
  await User.findByIdAndUpdate(req.userId, { pinHash: await bcrypt.hash(pin, 10) });
  res.json({ ok: true, pinEnabled: true });
});

router.post('/unlock', auth, async (req, res) => {
  const user = await User.findById(req.userId).select('pinHash');
  if (!user?.pinHash) return res.status(400).json({ message: 'Set a PIN in Security first.' });
  if (!(await bcrypt.compare(String(req.body.pin || ''), user.pinHash))) {
    return res.status(401).json({ message: 'Incorrect PIN.' });
  }
  res.json({ ok: true });
});

router.get('/push/public-key', auth, (req, res) => {
  res.json({ publicKey: process.env.VAPID_PUBLIC_KEY || '', configured: Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) });
});

router.get('/push/status', auth, async (req, res) => {
  const user = await User.findById(req.userId).select('pushSubscriptions');
  res.json({ subscribed: Boolean(user?.pushSubscriptions?.length), configured: Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) });
});

router.post('/push-subscription', auth, async (req, res) => {
  const subscription = req.body;
  if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
    return res.status(400).json({ message: 'A valid browser push subscription is required.' });
  }
  await User.updateOne(
    { _id: req.userId },
    { $pull: { pushSubscriptions: { endpoint: subscription.endpoint } } }
  );
  await User.updateOne(
    { _id: req.userId },
    { $push: { pushSubscriptions: subscription } }
  );
  res.json({ ok: true });
});

router.delete('/push-subscription', auth, async (req, res) => {
  const endpoint = String(req.body.endpoint || '');
  if (!endpoint) return res.status(400).json({ message: 'Subscription endpoint is required.' });
  await User.updateOne({ _id: req.userId }, { $pull: { pushSubscriptions: { endpoint } } });
  res.json({ ok: true });
});

router.post('/register', async (req, res) => {
  try {
    const { name, email, phone, password, pin } = req.body;
    if (!name || !email || !password) return res.status(400).json({ message: 'Name, email and password are required' });
    if (!validPin(pin)) return res.status(400).json({ message: 'Security PIN must contain 4 to 8 digits.' });
    if (await User.findOne({ email })) return res.status(400).json({ message: 'Email already registered' });
    if (phone && await User.findOne({ phone })) return res.status(400).json({ message: 'Phone already registered' });
    const user = await User.create({
      name,
      email,
      phone: phone || '',
      password: await bcrypt.hash(password, 10),
      pinHash: await bcrypt.hash(String(pin), 10),
    });
    res.json({ token: sign(user), user: pub(user) });
  } catch (e) { res.status(500).json({ message: e.message }); }
});

router.post('/forgot-password', async (req, res) => {
  const response = { message: 'If an account exists for that email, a reset link has been sent.' };
  const email = String(req.body.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.json(response);

  const transporter = createMailTransporter();
  if (!transporter) return res.status(503).json({ message: 'Password reset email is not configured on the server.' });

  const rateLimitKey = `${req.ip}:${email}`;
  const lastRequestAt = resetRequests.get(rateLimitKey) || 0;
  if (Date.now() - lastRequestAt < 60_000) return res.json(response);
  resetRequests.set(rateLimitKey, Date.now());

  try {
    const user = await User.findOne({ email });
    if (!user) return res.json(response);

    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    user.resetPasswordTokenHash = tokenHash;
    user.resetPasswordExpiresAt = new Date(Date.now() + 15 * 60 * 1000);
    await user.save();

    const resetUrl = new URL('/forgot-password', process.env.FRONTEND_URL || process.env.RENDER_EXTERNAL_URL || 'http://127.0.0.1:5173');
    resetUrl.searchParams.set('token', token);
    try {
      await transporter.sendMail({
        from: process.env.SMTP_FROM,
        to: user.email,
        subject: 'Reset your Finance Tracker password',
        text: `Use this link within 15 minutes to reset your password: ${resetUrl.href}`,
        html: `<p>Use this link within 15 minutes to reset your password:</p><p><a href="${resetUrl.href}">Reset password</a></p>`,
      });
    } catch (error) {
      await User.updateOne({ _id: user._id, resetPasswordTokenHash: tokenHash }, { $unset: { resetPasswordTokenHash: 1, resetPasswordExpiresAt: 1 } });
      throw error;
    }
    return res.json(response);
  } catch (error) {
    console.error('Password reset email failed:', error.message);
    return res.json(response);
  }
});

router.post('/reset-password', async (req, res) => {
  const token = String(req.body.token || '');
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (password.length < 8 || password.length > 128) {
    return res.status(400).json({ message: 'Password must be between 8 and 128 characters.' });
  }
  if (!/^[a-f0-9]{64}$/.test(token)) return res.status(400).json({ message: 'This reset link is invalid or expired.' });

  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const user = await User.findOneAndUpdate(
    { email, resetPasswordTokenHash: tokenHash, resetPasswordExpiresAt: { $gt: new Date() } },
    {
      $set: { password: await bcrypt.hash(password, 10) },
      $unset: { resetPasswordTokenHash: 1, resetPasswordExpiresAt: 1 },
    },
    { new: true }
  );
  if (!user) return res.status(400).json({ message: 'This reset link is invalid or expired.' });
  return res.json({ message: 'Password reset successfully. You can now sign in.' });
});

router.post('/login', async (req, res) => {
  try {
    const identity = (req.body.username || req.body.email || req.body.emailOrPhone || req.body.phone || '').trim();
    const user = await User.findOne({
      $or: [{ email: identity.toLowerCase() }, { phone: identity }],
    });
    if (!user || !(await bcrypt.compare(req.body.password || '', user.password)))
      return res.status(400).json({ message: 'Invalid credentials' });
    if (!validPin(req.body.pin)) return res.status(400).json({ message: 'Enter a valid 4 to 8 digit security PIN.' });
    if (!(await verifyOrEnrollPin(user, req.body.pin))) return res.status(401).json({ message: 'Incorrect security PIN.' });
    res.json({ token: sign(user), user: pub(user) });
  } catch (e) { res.status(500).json({ message: e.message }); }
});

router.post('/request-otp', async (req, res) => {
  try {
    const phone = (req.body.phone || '').trim();
    if (!phone) return res.status(400).json({ message: 'Phone number required' });
    const user = await User.findOne({ phone });
    if (!user) return res.status(404).json({ message: 'Phone number not registered' });

    if (user.otpSentAt && Date.now() - user.otpSentAt.getTime() < 30 * 1000) {
      return res.status(429).json({ message: 'Please wait 30 seconds before requesting another OTP.' });
    }

    const otpCode = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    const sentBySms = await deliverOtp(phone, otpCode);
    user.otpHash = await bcrypt.hash(otpCode, 10);
    user.otpExpiresAt = new Date(Date.now() + 5 * 60 * 1000);
    user.otpSentAt = new Date();
    user.otpAttempts = 0;
    await user.save();

    res.json({
      message: sentBySms ? `A login code was sent to ${phone}. It expires in 5 minutes.` : 'Development OTP generated. It expires in 5 minutes.',
      ...(sentBySms ? {} : { developmentCode: otpCode }),
    });
  } catch (e) { res.status(e.statusCode || 500).json({ message: e.message }); }
});

router.post('/verify-otp', async (req, res) => {
  try {
    const { phone, otp, pin } = req.body;
    const user = await User.findOne({ phone });
    if (!user) return res.status(404).json({ message: 'Phone number not registered' });
    if (!user.otpHash || !user.otpExpiresAt || user.otpExpiresAt < Date.now()) {
      return res.status(400).json({ message: 'OTP expired or invalid' });
    }
    if (user.otpAttempts >= 5) {
      user.otpHash = '';
      user.otpExpiresAt = null;
      await user.save();
      return res.status(429).json({ message: 'Too many incorrect attempts. Request a new OTP.' });
    }
    if (!(await bcrypt.compare(String(otp || ''), user.otpHash))) {
      user.otpAttempts += 1;
      if (user.otpAttempts >= 5) {
        user.otpHash = '';
        user.otpExpiresAt = null;
      }
      await user.save();
      return res.status(400).json({ message: 'Incorrect OTP' });
    }
    if (!validPin(pin)) return res.status(400).json({ message: 'Enter a valid 4 to 8 digit security PIN.' });
    if (!(await verifyOrEnrollPin(user, pin))) return res.status(401).json({ message: 'Incorrect security PIN.' });

    user.otpHash = '';
    user.otpExpiresAt = null;
    user.otpAttempts = 0;
    await user.save();
    res.json({ token: sign(user), user: pub(user) });
  } catch (e) { res.status(500).json({ message: e.message }); }
});

module.exports = router;
