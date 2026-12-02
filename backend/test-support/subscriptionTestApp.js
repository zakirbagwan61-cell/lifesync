// Subscription tests reuse the bill test app: it starts the whole API with a controllable clock.
import assert from 'node:assert/strict';
import { startBillApp } from './billTestApp.js';

export { START } from './billTestApp.js';

export const sampleSubscription = (extra = {}) => ({
  name: 'Netflix',
  cost: 649,
  cycle: 'Monthly',
  nextRenewal: '2026-12-10',
  autoRenew: true,
  ...extra,
});

export async function startSubscriptionApp(t, options) {
  const app = await startBillApp(t, options);

  async function signUp(name) {
    const user = await app.signUp(name);
    return {
      ...user,
      async addSubscription(extra) {
        const res = await user.as('POST', '/subscriptions', sampleSubscription(extra));
        assert.equal(res.status, 201, res.text);
        return res.data.subscription;
      },
      async subscriptions(query = '') {
        return (await user.as('GET', `/subscriptions${query}`)).data.subscriptions;
      },
      renew: (subscription) => user.as('PATCH', `/subscriptions/${subscription.id}/renew`),
      async summary() {
        return (await user.as('GET', '/subscriptions/summary')).data.summary;
      },
    };
  }

  return { ...app, signUp };
}
