import { PieChart, Pie, Cell, Tooltip, Legend, ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid } from 'recharts';

const COLORS = ['#6366f1', '#10b981', '#f59e0b', '#ef4444', '#06b6d4', '#8b5cf6', '#ec4899', '#84cc16'];

export default function Charts({ summary }) {
  if (!summary) return null;
  return (
    <section className="grid gap-6 md:grid-cols-2">
      <div className="card">
        <h2 className="mb-2 font-semibold text-slate-700">Spending by category</h2>
        {summary.categories.length ? (
          <ResponsiveContainer width="100%" height={260}>
            <PieChart>
              <Pie data={summary.categories} dataKey="value" nameKey="name" innerRadius={55} outerRadius={90} paddingAngle={3}>
                {summary.categories.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
              </Pie>
              <Tooltip /><Legend />
            </PieChart>
          </ResponsiveContainer>
        ) : <p className="py-16 text-center text-sm text-slate-400">No expenses yet</p>}
      </div>

      <div className="card">
        <h2 className="mb-2 font-semibold text-slate-700">Income vs expense (6 months)</h2>
        {summary.monthly.length ? (
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={summary.monthly}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="month" fontSize={12} /><YAxis fontSize={12} />
              <Tooltip /><Legend />
              <Bar dataKey="income" fill="#10b981" radius={[4, 4, 0, 0]} />
              <Bar dataKey="expense" fill="#ef4444" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        ) : <p className="py-16 text-center text-sm text-slate-400">No data yet</p>}
      </div>
    </section>
  );
}
