import { useState, useEffect } from 'react';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, Legend, CartesianGrid } from 'recharts';
import api from '../api';

const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');

export default function ForecastCard() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    api.get('/transactions/forecast')
      .then((res) => { if (active) setData(res.data); })
      .catch(() => {})
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  if (loading) {
    return (
      <div className="card p-5">
        <div className="animate-pulse space-y-3">
          <div className="h-5 w-48 rounded bg-slate-200 dark:bg-slate-700" />
          <div className="h-48 rounded-xl bg-slate-100 dark:bg-slate-800" />
        </div>
      </div>
    );
  }

  if (!data || !data.dailySeries?.length) return null;

  const exceeding = (data.byCategory || []).filter((c) => c.willExceed);

  return (
    <section className="card space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
        <div>
          <h2 className="text-lg font-semibold text-slate-800 dark:text-white flex items-center gap-2">
            <span>📈 Spending Forecast</span>
            <span className="rounded-full bg-violet-100 px-2 py-0.5 text-xs font-semibold text-violet-700 dark:bg-violet-950/60 dark:text-violet-300">
              End-of-Month Projection
            </span>
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Based on your 14-day spending trajectory and upcoming scheduled bills.
          </p>
        </div>

        <div className="flex items-center gap-4 text-xs">
          <div>
            <p className="text-slate-400">Spent So Far</p>
            <p className="font-semibold text-slate-700 dark:text-slate-200">{inr(data.spentSoFar)}</p>
          </div>
          <div>
            <p className="text-slate-400">Projected Total</p>
            <p className="font-semibold text-rose-600 dark:text-rose-400">{inr(data.projectedTotal)}</p>
          </div>
          <div>
            <p className="text-slate-400">Projected Balance</p>
            <p className={`font-semibold ${data.projectedBalance >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
              {inr(data.projectedBalance)}
            </p>
          </div>
        </div>
      </div>

      {/* AI Coach Paragraph */}
      {data.coaching && (
        <div className="rounded-2xl border border-indigo-100 bg-gradient-to-r from-indigo-50/80 to-purple-50/80 p-3.5 text-xs text-slate-700 dark:border-indigo-900/40 dark:from-indigo-950/30 dark:to-purple-950/30 dark:text-slate-300">
          <p className="flex items-center gap-1.5 font-semibold text-indigo-700 dark:text-indigo-300 mb-1">
            <span>✨ AI Spending Coach</span>
          </p>
          <p className="leading-relaxed">{data.coaching}</p>
        </div>
      )}

      {/* Cumulative Chart */}
      <div className="h-64 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data.dailySeries} margin={{ top: 10, right: 15, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} opacity={0.3} />
            <XAxis dataKey="day" fontSize={11} tickLine={false} tickFormatter={(d) => `Day ${d}`} />
            <YAxis fontSize={11} tickLine={false} tickFormatter={(v) => `₹${v >= 1000 ? `${Math.round(v / 1000)}k` : v}`} />
            <Tooltip
              formatter={(value, name) => [inr(value), name === 'actual' ? 'Actual Spend' : 'Projected Trajectory']}
              labelFormatter={(label) => `Day ${label}`}
              contentStyle={{ borderRadius: '0.75rem', fontSize: '12px' }}
            />
            <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
            <Line
              type="monotone"
              dataKey="actual"
              stroke="#6366f1"
              strokeWidth={2.5}
              dot={{ r: 2 }}
              activeDot={{ r: 5 }}
              name="Actual Spend"
              connectNulls={false}
            />
            <Line
              type="monotone"
              dataKey="projected"
              stroke="#a855f7"
              strokeWidth={2}
              strokeDasharray="5 5"
              dot={false}
              name="Projected (Dashed)"
            />
          </LineChart>
        </ResponsiveContainer>
      </div>

      {/* Categories at Risk / Overrun Alerts */}
      {exceeding.length > 0 && (
        <div className="space-y-2 pt-1">
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            Categories Projected to Exceed Budget:
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            {exceeding.map((cat) => (
              <div
                key={cat.category}
                className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50/70 p-3 text-xs dark:border-rose-800/50 dark:bg-rose-950/20"
              >
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-slate-800 dark:text-slate-100">{cat.category}</span>
                    <span className="rounded-full bg-rose-200/80 px-2 py-0.5 text-[10px] font-bold uppercase text-rose-800 dark:bg-rose-900/60 dark:text-rose-200">
                      will exceed budget
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Spent {inr(cat.spent)} of {inr(cat.budget)} budget · Projected: {inr(cat.projected)}
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-bold text-rose-600 dark:text-rose-400">+{inr(cat.projectedOverrun)}</p>
                  {cat.breachDate && (
                    <p className="text-[10px] text-slate-400">Breach ~{cat.breachDate.slice(5)}</p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
