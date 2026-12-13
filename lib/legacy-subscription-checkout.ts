export function isAllowedLegacyCheckoutEmail(
  email: string,
  allowedEmail: string | undefined,
): boolean {
  const normalizedAllowedEmail = allowedEmail?.trim().toLowerCase();
  return Boolean(normalizedAllowedEmail)
    && email.trim().toLowerCase() === normalizedAllowedEmail;
}

export function shouldConvertLegacyMemberToSubscription(
  legacyMember: boolean,
  conversionMarker: boolean,
  liveMode: boolean,
  paymentConfirmed: boolean,
  testSession: boolean,
): boolean {
  return legacyMember && conversionMarker && liveMode && paymentConfirmed && !testSession;
}
