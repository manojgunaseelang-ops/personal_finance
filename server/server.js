require('dotenv').config();
const dns = require('node:dns');
const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const path = require('node:path');
const { startReminderPushScheduler } = require('./services/reminderPush');
const { getNetworkTime } = require('./services/networkTime');

const dnsServers = (process.env.MONGO_DNS_SERVERS || '')
  .split(',')
  .map((server) => server.trim())
  .filter(Boolean);

if (dnsServers.length) dns.setServers(dnsServers);

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

app.use('/api/auth', require('./routes/auth'));
app.use('/api/transactions', require('./routes/transactions'));

app.get('/api/time', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store').json({ timestamp: await getNetworkTime(), source: 'network' });
  } catch (error) {
    console.error('Network time sync failed:', error.message);
    res.status(503).json({ message: 'Network time is unavailable.' });
  }
});

app.get('/api/health/ai', (req, res) => {
  const hasKey = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim());
  res.json({
    gemini: hasKey,
    model: process.env.GEMINI_MODEL || 'gemini-3.8-flash',
  });
});

if (process.env.NODE_ENV === 'production') {
  const clientBuild = path.resolve(__dirname, '../client/dist');
  app.use(express.static(clientBuild));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(clientBuild, 'index.html'), (error) => {
      if (error) next(error);
    });
  });
}

mongoose
  .connect(process.env.MONGO_URI)
  .then(() => {
    startReminderPushScheduler();
    app.listen(process.env.PORT || 5000, () => console.log('API running'));
  })
  .catch((e) => console.error('DB error:', e.message));
