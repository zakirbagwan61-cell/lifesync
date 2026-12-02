// The dashboard: summary figures, insights and chart data. It only reads, and everything is
// worked out from the user's own records on every request.
import { dateInZone } from '../utils/dates.js';
import {
  RECENT_ACTIVITY_LIMIT,
  SPENDING_MONTHS_BACK,
  TASK_MONTHS_AHEAD,
  TASK_MONTHS_BACK,
  buildRecommendations,
  documentAlerts,
  financialInsight,
  monthWindow,
  productivityInsight,
  spendingByCategory,
  spendingByMonth,
  spendingInsight,
  tasksByMonth,
} from '../utils/dashboardStats.js';
import { totalCosts } from '../utils/subscriptionRenewal.js';

export function createDashboardService({ store, activity, clock = () => new Date() }) {
  const todayFor = (user) => dateInZone(clock(), user.timeZone);

  // Every record the dashboard looks at, all limited to this user.
  async function load(user) {
    const { repos } = store;
    const [bills, documents, subscriptions, tasks, appointments] = await Promise.all([
      repos.bills.list(user.id),
      repos.documents.list(user.id),
      repos.subscriptions.list(user.id),
      repos.tasks.list(user.id),
      repos.appointments.list(user.id),
    ]);
    return { bills, documents, subscriptions, tasks, appointments };
  }

  return {
    async overview(user) {
      const today = todayFor(user);
      const records = await load(user);
      const { bills, documents, subscriptions, tasks, appointments } = records;
      const alerts = documentAlerts(documents, today);
      const finances = financialInsight(bills, today);
      const pendingTasks = tasks.filter((task) => !task.completed);

      return {
        summary: {
          pendingBills: {
            count: bills.filter((bill) => bill.status !== 'paid').length,
            outstanding: finances.outstanding,
          },
          subscriptionsPerMonth: totalCosts(subscriptions).monthlyTotal,
          documentAlerts: alerts.count,
          tasks: {
            today: pendingTasks.filter((task) => task.deadline === today).length,
            overdue: pendingTasks.filter((task) => task.deadline < today).length,
          },
        },
        documentAlerts: alerts,
        recentActivity: (await activity.list(user.id)).slice(0, RECENT_ACTIVITY_LIMIT),
        hasAnyData:
          bills.length + tasks.length + documents.length + subscriptions.length + appointments.length > 0,
      };
    },

    async insights(user) {
      const today = todayFor(user);
      const records = await load(user);
      const { risenEnough, ...spending } = spendingInsight(records.bills, today);
      return {
        spending,
        productivity: productivityInsight(records.tasks, today),
        finances: financialInsight(records.bills, today),
        recommendations: buildRecommendations(records, { ...spending, risenEnough }, today),
      };
    },

    async charts(user) {
      const today = todayFor(user);
      const { bills, tasks } = await load(user);
      const finances = financialInsight(bills, today);
      const amounts = (name) => finances[name].amount;
      return {
        spendingByMonth: spendingByMonth(bills, monthWindow(today, SPENDING_MONTHS_BACK)),
        categories: {
          paid: spendingByCategory(bills, 'paid'),
          all: spendingByCategory(bills, 'all'),
        },
        billStatus: {
          counts: {
            paid: finances.paid.count,
            pending: finances.pending.count,
            overdue: finances.overdue.count,
          },
          amounts: { paid: amounts('paid'), pending: amounts('pending'), overdue: amounts('overdue') },
          outstanding: finances.outstanding,
        },
        tasksByMonth: tasksByMonth(tasks, monthWindow(today, TASK_MONTHS_BACK, TASK_MONTHS_AHEAD)),
      };
    },
  };
}
