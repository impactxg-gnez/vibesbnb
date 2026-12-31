import { NextRequest, NextResponse } from 'next/server';
import { getUserFromRequest } from '@/lib/auth/getUserFromRequest';
import { isReferralAffiliateEnabled } from '@/lib/referrals/config';
import { recordReferralShare } from '@/lib/referrals/store';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  if (!isReferralAffiliateEnabled()) {
    return NextResponse.json({ enabled: false, recorded: false });
  }

  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const channel = typeof body?.channel === 'string' ? body.channel : 'copy_link';
  const linkType = typeof body?.linkType === 'string' ? body.linkType : 'guest';
  const sharedUrl = typeof body?.sharedUrl === 'string' ? body.sharedUrl : undefined;

  try {
    const result = await recordReferralShare({
      userId: user.id,
      channel,
      linkType,
      sharedUrl,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    console.warn('[referrals] share tracking failed', error);
    return NextResponse.json({ ok: false, recorded: false });
  }
}
