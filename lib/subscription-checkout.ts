import { supabase } from "./supabase";

export async function reserveSubscriptionCheckout(
  email: string,
  personId: string,
  lockId: string,
  expiresAt: string,
): Promise<boolean> {
  const { data, error } = await supabase.rpc("reserve_subscription_checkout", {
    p_email: email,
    p_person_id: personId,
    p_lock_id: lockId,
    p_expires_at: expiresAt,
  });
  if (error) throw error;
  return data === true;
}

export async function releaseSubscriptionCheckout(
  lockId: string,
): Promise<void> {
  const { error } = await supabase
    .from("subscription_checkout_locks")
    .update({
      lock_id: null,
      expires_at: null,
    })
    .eq("lock_id", lockId);
  if (error) throw error;
}
