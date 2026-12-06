export const SUBSCRIPTION_GRACE_PERIOD_MS = 72 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export type ManagedSubscription = {
  status: string;
  next_payment_at: string | null;
  last_payment_failed_at: string | null;
};

export function hasManagedSubscriptionAccess(
  accessManagement: string,
  subscriptions: ManagedSubscription[],
  now: number,
  legacyMember = false,
): boolean {
  return !legacyMember
    && accessManagement === "subscription"
    && subscriptions.some((subscription) => hasValidSubscriptionAccess(subscription, now));
}

export function hasValidSubscriptionAccess(
  subscription: ManagedSubscription,
  now: number,
): boolean {
  if (
    subscription.last_payment_failed_at
    && ["past_due", "unpaid", "canceled"].includes(subscription.status)
  ) {
    const failedAt = Date.parse(subscription.last_payment_failed_at);
    return Number.isFinite(failedAt)
      && now < failedAt + SUBSCRIPTION_GRACE_PERIOD_MS;
  }

  const periodEnd = subscription.next_payment_at
    ? Date.parse(subscription.next_payment_at)
    : Number.NaN;
  if (
    (subscription.status === "paid" || subscription.status === "canceled")
    && Number.isFinite(periodEnd)
    && periodEnd > now
  ) {
    return true;
  }

  return false;
}

export function remainingGraceDays(
  failedAt: string,
  now: number,
): number {
  const deadline = Date.parse(failedAt) + SUBSCRIPTION_GRACE_PERIOD_MS;
  if (!Number.isFinite(deadline)) return 0;
  return Math.max(0, Math.ceil((deadline - now) / DAY_MS));
}

export function isGracePeriodExpired(
  failedAt: string,
  now: number,
): boolean {
  const deadline = Date.parse(failedAt) + SUBSCRIPTION_GRACE_PERIOD_MS;
  return Number.isFinite(deadline) && now >= deadline;
}
