import { NextRequest, NextResponse } from 'next/server';
import { authenticateAdminRequest } from '@/lib/auth/authenticateAdminRequest';
import { isReferralAffiliateEnabled } from '@/lib/referrals/config';
import { adminReferralsBoard } from '@/lib/referrals/store';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  if (!isReferralAffiliateEnabled()) {
    return NextResponse.json({
      enabled: false,
      rows: [],
      stats: {
        totalLinks: 0,
        usedLinks: 0,
        unusedLinks: 0,
        explicitlySharedLinks: 0,
        totalSignups: 0,
        completedReferrals: 0,
        pendingReferrals: 0,
        totalCreditsAwarded: 0,
      },
    });
  }

  const auth = await authenticateAdminRequest(request);
  if ('response' in auth) return auth.response;

  try {
    return NextResponse.json(await adminReferralsBoard());
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to load referral links';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
