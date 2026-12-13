/** Server-owned policy. Public mode only controls which login UI is shown. */
export function isPracticeMode(): boolean {
  return (process.env.PUBLIC_LAB_MODE || import.meta.env.PUBLIC_LAB_MODE) === 'practice';
}

export function approvedStudent(sub: string, email: string, hostedDomain: string | undefined) {
  const domains = (process.env.KIIT_ALLOWED_HOSTED_DOMAINS || '')
    .split(',').map((value) => value.trim().toLowerCase()).filter(Boolean);
  if (!hostedDomain || !domains.includes(hostedDomain.toLowerCase()) ||
      !domains.some((domain) => email.toLowerCase().endsWith('@' + domain))) return null;
  try {
    const roster = JSON.parse(process.env.KIIT_STUDENT_ROSTER_JSON || '{}') as Record<string, unknown>;
    const entry = roster[sub] as { email?: unknown; name?: unknown; rollNo?: unknown } | undefined;
    if (!entry || typeof entry.email !== 'string' || entry.email.toLowerCase() !== email.toLowerCase() ||
        typeof entry.name !== 'string' || !entry.name.trim() || entry.name.length > 120 ||
        typeof entry.rollNo !== 'string' || !/^[A-Za-z0-9._-]{1,64}$/.test(entry.rollNo)) return null;
    return { name: entry.name.trim(), rollNo: entry.rollNo.trim() };
  } catch {
    return null;
  }
}

export function approvedGoogleIdentity(payload: {
  sub?: string; email?: string; email_verified?: boolean; hd?: string; name?: string;
}) {
  if (!payload.sub || !payload.email || payload.email_verified !== true) return null;
  return isPracticeMode()
    ? { name: payload.name || payload.email.split('@')[0], rollNo: undefined }
    : approvedStudent(payload.sub, payload.email, payload.hd);
}
