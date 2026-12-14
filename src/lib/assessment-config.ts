/** Server-owned policy. Public mode only controls which login UI is shown. */
export function isPracticeMode(): boolean {
  return (process.env.PUBLIC_LAB_MODE || import.meta.env.PUBLIC_LAB_MODE) === 'practice';
}

export function isOrganizationGoogleIdentity(email: string, hostedDomain: string | undefined) {
  const domains = (process.env.ORG_ALLOWED_HOSTED_DOMAINS || '')
    .split(',').map((value) => value.trim().toLowerCase()).filter(Boolean);
  const normalizedHostedDomain = hostedDomain?.trim().toLowerCase();
  const emailDomain = email.trim().toLowerCase().split('@').at(-1);
  return Boolean(normalizedHostedDomain && domains.includes(normalizedHostedDomain) &&
    emailDomain === normalizedHostedDomain);
}

export function approvedGoogleIdentity(payload: {
  sub?: string; email?: string; email_verified?: boolean; hd?: string; name?: string;
}) {
  if (!payload.sub || !payload.email || payload.email_verified !== true) return null;
  if (!isPracticeMode() && !isOrganizationGoogleIdentity(payload.email, payload.hd)) return null;
  const name = payload.name?.trim() || payload.email.split('@')[0];
  return { name: name.slice(0, 120), rollNo: undefined };
}
