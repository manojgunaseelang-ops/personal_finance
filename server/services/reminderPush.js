const webPush = require('web-push');
const Reminder = require('../models/Reminder');
const User = require('../models/User');
const Goal = require('../models/Goal');
const MonthlyIncome = require('../models/MonthlyIncome');
const { getNetworkTime } = require('./networkTime');

let running = false;
let goalReminderRunning = false;

function datePartsInTimeZone(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  return Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
}

async function deliverDueReminders() {
  if (running || !process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) return;
  running = true;
  try {
    const due = await Reminder.find({ completed: false, dueDate: { $lte: new Date() } }).sort({ dueDate: 1 }).limit(100);
    for (const reminder of due) {
      const user = await User.findById(reminder.user).select('pushSubscriptions');
      if (!user?.pushSubscriptions?.length) continue;

      const claimed = await Reminder.findOneAndUpdate(
        { _id: reminder._id, completed: false, dueDate: reminder.dueDate, pushSentFor: { $ne: reminder.dueDate } },
        { $set: { pushSentFor: reminder.dueDate } },
        { new: true }
      );
      if (!claimed) continue;

      const payload = JSON.stringify({
        title: `Reminder: ${reminder.title}`,
        body: [
          reminder.kind ? reminder.kind.replaceAll('-', ' ') : '',
          reminder.amount ? `₹${Number(reminder.amount).toLocaleString('en-IN')}` : 'Amount not set',
          `Due ${new Date(reminder.dueDate).toLocaleString('en-IN')}`,
          reminder.notes ? `Message: ${reminder.notes}` : '',
        ].filter(Boolean).join(' · '),
        url: '/reminders',
        tag: `finance-reminder-${reminder._id}-${new Date(reminder.dueDate).getTime()}`,
      });
      let delivered = false;
      for (const subscription of user.pushSubscriptions) {
        try {
          await webPush.sendNotification(subscription.toObject ? subscription.toObject() : subscription, payload);
          delivered = true;
        } catch (error) {
          if (error.statusCode === 404 || error.statusCode === 410) {
            await User.updateOne({ _id: user._id }, { $pull: { pushSubscriptions: { endpoint: subscription.endpoint } } });
          } else {
            console.error('Reminder push failed:', error.message);
          }
        }
      }
      if (!delivered) {
        await Reminder.updateOne({ _id: reminder._id, pushSentFor: reminder.dueDate }, { $set: { pushSentFor: null } });
      }
    }
  } catch (error) {
    console.error('Reminder push scheduler failed:', error.message);
  } finally {
    running = false;
  }
}

async function deliverGoalReminders() {
  if (goalReminderRunning || !process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) return;
  goalReminderRunning = true;
  try {
    const now = new Date(await getNetworkTime());
    const goals = await Goal.find({ deadline: { $ne: null }, completedAt: null })
      .select('user name target saved deadline timeZone lastReminderMonth')
      .lean();

    for (const goal of goals) {
      let localDate;
      try {
        localDate = datePartsInTimeZone(now, goal.timeZone || 'UTC');
      } catch {
        localDate = datePartsInTimeZone(now, 'UTC');
      }
      const localDay = Number(localDate.day);
      if (localDay > 3) continue;

      const currentMonth = `${localDate.year}-${localDate.month}`;
      const deadlineMonth = new Date(goal.deadline).toISOString().slice(0, 7);
      if (deadlineMonth < currentMonth || goal.lastReminderMonth === currentMonth) continue;

      const user = await User.findById(goal.user).select('pushSubscriptions');
      if (!user?.pushSubscriptions?.length) continue;

      const claimed = await Goal.findOneAndUpdate(
        { _id: goal._id, lastReminderMonth: { $ne: currentMonth } },
        { $set: { lastReminderMonth: currentMonth, lastReminderAt: now } },
        { new: true }
      );
      if (!claimed) continue;

      const deadlineYear = Number(deadlineMonth.slice(0, 4));
      const deadlineMonthNumber = Number(deadlineMonth.slice(5, 7));
      const remainingMonths = Math.max(1, (deadlineYear - Number(localDate.year)) * 12 + deadlineMonthNumber - Number(localDate.month) + 1);
      const remainingAmount = Math.max(0, Number(goal.target || 0) - Number(goal.saved || 0));
      const monthlyTarget = remainingAmount / remainingMonths;
      const income = await MonthlyIncome.findOne({ user: goal.user, month: currentMonth }).select('amount').lean();
      const incomeShare = Number(income?.amount) > 0
        ? ` (${(monthlyTarget / Number(income.amount) * 100).toFixed(1)}% of monthly income)`
        : ' (monthly income not set)';
      const payload = JSON.stringify({
        title: `Goal reminder: ${goal.name}`,
        body: `Aim to set aside ₹${monthlyTarget.toLocaleString('en-IN', { maximumFractionDigits: 2 })} this month${incomeShare} toward your ₹${Number(goal.target).toLocaleString('en-IN')} target by ${deadlineMonth}. Reminder only; no money is deducted.`,
        url: '/goals',
        tag: `goal-reminder-${goal._id}-${currentMonth}`,
      });

      let delivered = false;
      for (const subscription of user.pushSubscriptions) {
        try {
          await webPush.sendNotification(subscription.toObject ? subscription.toObject() : subscription, payload);
          delivered = true;
        } catch (error) {
          if (error.statusCode === 404 || error.statusCode === 410) {
            await User.updateOne({ _id: user._id }, { $pull: { pushSubscriptions: { endpoint: subscription.endpoint } } });
          } else {
            console.error('Goal reminder push failed:', error.message);
          }
        }
      }
      if (!delivered) {
        await Goal.updateOne(
          { _id: goal._id, lastReminderMonth: currentMonth },
          { $set: { lastReminderMonth: '', lastReminderAt: null } }
        );
      }
    }
  } catch (error) {
    console.error('Goal reminder scheduler failed:', error.message);
  } finally {
    goalReminderRunning = false;
  }
}

function startReminderPushScheduler() {
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) {
    console.warn('Background reminder push is disabled. Configure VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY in server/.env.');
    return;
  }
  webPush.setVapidDetails(
    process.env.VAPID_SUBJECT || 'mailto:admin@example.com',
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );
  deliverDueReminders();
  deliverGoalReminders();
  setInterval(deliverDueReminders, 15000);
  setInterval(deliverGoalReminders, 60000);
}

module.exports = { startReminderPushScheduler };
