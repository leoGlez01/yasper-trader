import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  hasManagedSubscriptionAccess,
  hasValidSubscriptionAccess,
  isGracePeriodExpired,
  remainingGraceDays,
  type ManagedSubscription,
} from "../lib/subscription-management";
import {
  isAllowedLegacyCheckoutEmail,
  shouldConvertLegacyMemberToSubscription,
} from "../lib/legacy-subscription-checkout";

const NOW = Date.parse("2026-11-14T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

function subscription(overrides: Partial<ManagedSubscription> = {}): ManagedSubscription {
  return {
    status: "paid",
    next_payment_at: new Date(NOW + DAY).toISOString(),
    last_payment_failed_at: null,
    ...overrides,
  };
}

describe("monthly subscription access", () => {
  it("allows only the configured historical customer's email to start checkout", () => {
    assert.equal(
      isAllowedLegacyCheckoutEmail("member@example.com", " Member@Example.com "),
      true,
    );
    assert.equal(
      isAllowedLegacyCheckoutEmail("another@example.com", "member@example.com"),
      false,
    );
    assert.equal(
      isAllowedLegacyCheckoutEmail("member@example.com", undefined),
      false,
    );
    assert.equal(
      shouldConvertLegacyMemberToSubscription(true, true, true, true, false),
      true,
    );
    assert.equal(
      shouldConvertLegacyMemberToSubscription(true, true, false, true, false),
      false,
    );
    assert.equal(
      shouldConvertLegacyMemberToSubscription(true, true, true, false, false),
      false,
    );
    assert.equal(
      shouldConvertLegacyMemberToSubscription(true, true, true, true, true),
      false,
    );
  });

  it("preserves manual customers without granting automatic subscription access", () => {
    assert.equal(
      hasManagedSubscriptionAccess("manual", [subscription()], NOW),
      false,
    );
    assert.equal(
      hasManagedSubscriptionAccess("subscription", [subscription()], NOW),
      true,
    );
    assert.equal(
      hasManagedSubscriptionAccess("subscription", [subscription()], NOW, true),
      false,
    );
  });

  it("allows paid access only through the current billing period", () => {
    assert.equal(
      hasValidSubscriptionAccess(
        subscription({ next_payment_at: new Date(NOW - 1).toISOString() }),
        NOW,
      ),
      false,
    );
  });

  it("keeps a failed payment in grace until exactly 72 hours", () => {
    const failedAt = new Date(NOW).toISOString();
    const failed = subscription({
      status: "past_due",
      next_payment_at: null,
      last_payment_failed_at: failedAt,
    });

    assert.equal(hasValidSubscriptionAccess(failed, NOW + 71 * 60 * 60 * 1000), true);
    assert.equal(isGracePeriodExpired(failedAt, NOW + 71 * 60 * 60 * 1000), false);
    assert.equal(hasValidSubscriptionAccess(failed, NOW + 72 * 60 * 60 * 1000), false);
    assert.equal(isGracePeriodExpired(failedAt, NOW + 72 * 60 * 60 * 1000), true);
  });

  it("reports days remaining with a ceiling and retains canceled paid access until period end", () => {
    const failedAt = new Date(NOW).toISOString();
    assert.equal(remainingGraceDays(failedAt, NOW), 3);
    assert.equal(remainingGraceDays(failedAt, NOW + DAY), 2);
    assert.equal(remainingGraceDays(failedAt, NOW + 72 * 60 * 60 * 1000), 0);

    assert.equal(
      hasValidSubscriptionAccess(
        subscription({
          status: "canceled",
          next_payment_at: new Date(NOW + DAY).toISOString(),
        }),
        NOW,
      ),
      true,
    );
  });
});
