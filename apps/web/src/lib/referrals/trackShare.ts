export type ReferralShareChannel =
  | 'copy_link'
  | 'copy_code'
  | 'whatsapp'
  | 'email'
  | 'twitter'
  | 'native_share';

/**
 * Notifies the backend whenever a user shares or copies a referral link/code so
 * the admin backend records the shared link even before it is claimed.
 */
export function notifyReferralShare(params: {
  channel: ReferralShareChannel;
  linkType: 'host' | 'guest' | 'code';
  sharedUrl?: string;
  accessToken?: string | null;
}) {
  if (typeof window === 'undefined') return;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (params.accessToken) {
    headers.Authorization = `Bearer ${params.accessToken}`;
  }
  fetch('/api/referrals/share', {
    method: 'POST',
    headers,
    keepalive: true,
    body: JSON.stringify({
      channel: params.channel,
      linkType: params.linkType,
      sharedUrl: params.sharedUrl,
    }),
  }).catch(() => {});
}
