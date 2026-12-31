import { createHash, randomBytes } from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createServiceClient } from '@/lib/supabase/service';
import {
  affiliateLinkForCode,
  hostReferralLinkForCode,
  isReferralAffiliateEnabled,
  referralAffiliateConfig as config,
  referralLinkForCode,
} from '@/lib/referrals/config';
import {
  affiliateCommissionForBooking,
  applyCreditsFifo,
  applyServiceFeeAdjustment,
  availableCreditBalance,
  canOpenPayout,
  checkoutDatePassed,
  creditExpiresAt,
  isCancelledOrRefunded,
  normalizeCode,
  normalizeEmail,
  payoutPeriod,
  restoreCreditsFifo,
  rewardCreditsForCompletedStay,
  roundMoney,
  type CreditLot,
} from '@/lib/referrals/logic';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ACTIVE_BOOKING_SKIP = new Set(['cancelled', 'rejected']);

function db() {
  return createServiceClient();
}

function quiet(error: { message?: string } | null | undefined): boolean {
  if (!error) return false;
  const message = error.message || '';
  return /relation .* does not exist|schema cache/i.test(message);
}

function makeCode(): string {
  const bytes = randomBytes(8);
  let out = '';
  for (const byte of bytes) out += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  return out;
}

export function hashIp(ip: string): string {
  return createHash('sha256').update(`vibesbnb-affiliate|${ip}`).digest('hex');
}

export function parseAffiliateCookie(raw: string | undefined | null): {
  affiliateId: string;
  clickedAt: Date;
} | null {
  if (!raw) return null;
  const [id, stamp] = raw.split('.');
  if (!id || !stamp) return null;
  const clickedAt = new Date(Number(stamp));
  if (!id || Number.isNaN(clickedAt.getTime())) return null;
  return { affiliateId: id, clickedAt };
}

type CreditRow = {
  id: string;
  user_id: string;
  amount: number | string;
  source_referral_id: string | null;
  expires_at: string;
  used_amount: number | string;
  status: string;
};

function toLot(row: CreditRow): CreditLot {
  return {
    id: row.id,
    amount: Number(row.amount) || 0,
    usedAmount: Number(row.used_amount) || 0,
    expiresAt: row.expires_at,
    status: row.status,
  };
}

async function loadCreditRows(supabase: SupabaseClient, userId: string): Promise<CreditRow[]> {
  const { data, error } = await supabase
    .from('referral_credits')
    .select('id, user_id, amount, source_referral_id, expires_at, used_amount, status')
    .eq('user_id', userId);
  if (error) {
    if (quiet(error)) return [];
    throw error;
  }
  return (data || []) as CreditRow[];
}

async function persistLots(supabase: SupabaseClient, before: CreditRow[], after: CreditLot[]) {
  for (const lot of after) {
    const prev = before.find((row) => row.id === lot.id);
    if (!prev) continue;
    if (
      Number(prev.used_amount) === lot.usedAmount &&
      prev.status === lot.status &&
      Number(prev.amount) === lot.amount
    ) {
      continue;
    }
    const { error } = await supabase
      .from('referral_credits')
      .update({
        used_amount: lot.usedAmount,
        status: lot.status,
        amount: lot.amount,
      })
      .eq('id', lot.id);
    if (error) throw error;
  }
}

export async function ensureReferralLink(userId: string): Promise<{ code: string; link: string; hostLink: string } | null> {
  if (!isReferralAffiliateEnabled()) return null;
  const supabase = db();
  const { data: existing, error } = await supabase
    .from('referrals')
    .select('code')
    .eq('referrer_user_id', userId)
    .is('referred_user_id', null)
    .maybeSingle();
  if (error) {
    if (quiet(error)) return null;
    throw error;
  }
  if (existing?.code) {
    const link = referralLinkForCode(existing.code);
    return { code: existing.code, link, hostLink: `${link}?type=host` };
  }
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = makeCode();
    const { error: insertError } = await supabase.from('referrals').insert({
      referrer_user_id: userId,
      referred_user_id: null,
      code,
      status: 'link',
      booking_id: null,
    });
    if (!insertError) {
      const link = referralLinkForCode(code);
      return { code, link, hostLink: `${link}?type=host` };
    }
    if (!/duplicate|unique/i.test(insertError.message || '')) {
      if (quiet(insertError)) return null;
      throw insertError;
    }
  }
  return null;
}

async function referrerEmail(supabase: SupabaseClient, userId: string): Promise<string> {
  try {
    const { data } = await supabase.auth.admin.getUserById(userId);
    return normalizeEmail(data.user?.email);
  } catch {
    return '';
  }
}

export async function claimReferralCode(params: {
  userId: string;
  email: string;
  code: string;
  createdAt?: string | null;
}): Promise<{ ok: boolean; reason?: string }> {
  if (!isReferralAffiliateEnabled()) return { ok: false, reason: 'disabled' };
  const code = normalizeCode(params.code);
  if (!code) return { ok: false, reason: 'empty' };

  const created = params.createdAt ? new Date(params.createdAt).getTime() : Date.now();
  const ageMs = Date.now() - created;
  if (Number.isFinite(ageMs) && ageMs > 7 * 24 * 60 * 60 * 1000) {
    return { ok: false, reason: 'not_new' };
  }

  const supabase = db();
  const { data: already } = await supabase
    .from('referrals')
    .select('id')
    .eq('referred_user_id', params.userId)
    .maybeSingle();
  if (already?.id) return { ok: false, reason: 'already_referred' };

  const { data: link } = await supabase
    .from('referrals')
    .select('referrer_user_id, code')
    .eq('code', code)
    .is('referred_user_id', null)
    .maybeSingle();
  if (!link?.referrer_user_id) return { ok: false, reason: 'unknown_code' };
  if (String(link.referrer_user_id) === String(params.userId)) {
    return { ok: false, reason: 'self' };
  }
  const ownerEmail = await referrerEmail(supabase, String(link.referrer_user_id));
  if (ownerEmail && ownerEmail === normalizeEmail(params.email)) {
    return { ok: false, reason: 'self' };
  }

  const { error } = await supabase.from('referrals').insert({
    referrer_user_id: link.referrer_user_id,
    referred_user_id: params.userId,
    code,
    status: 'pending',
    booking_id: null,
  });
  if (error) {
    if (/duplicate|unique/i.test(error.message || '')) return { ok: false, reason: 'already_referred' };
    if (quiet(error)) return { ok: false, reason: 'unavailable' };
    throw error;
  }
  return { ok: true };
}

async function friendIsEligible(
  supabase: SupabaseClient,
  userId: string,
  exceptBookingId?: string
): Promise<boolean> {
  const { data: referral, error } = await supabase
    .from('referrals')
    .select('id, status')
    .eq('referred_user_id', userId)
    .maybeSingle();
  if (error || !referral) return false;
  if (referral.status === 'void') return false;

  const { data: markers } = await supabase
    .from('referral_credits')
    .select('status')
    .eq('user_id', userId)
    .like('status', 'offer:%');
  if ((markers || []).length > 0) return false;

  const { data: bookings, error: bookingError } = await supabase
    .from('bookings')
    .select('id, status')
    .eq('user_id', userId)
    .limit(50);
  if (bookingError) return false;
  return !(bookings || []).some((row) => {
    if (exceptBookingId && String(row.id) === String(exceptBookingId)) return false;
    return !ACTIVE_BOOKING_SKIP.has(String(row.status || ''));
  });
}

async function balanceOf(supabase: SupabaseClient, userId: string, now = new Date()): Promise<number> {
  const rows = await loadCreditRows(supabase, userId);
  const expired = rows.filter(
    (row) => row.status === 'available' && new Date(row.expires_at).getTime() <= now.getTime()
  );
  for (const row of expired) {
    await supabase.from('referral_credits').update({ status: 'expired' }).eq('id', row.id);
    row.status = 'expired';
  }
  return availableCreditBalance(rows.map(toLot), now);
}

export async function previewAdjustment(userId: string, serviceFee: number) {
  if (!isReferralAffiliateEnabled()) {
    return { enabled: false, creditsApplied: 0, friendDiscount: 0, creditBalance: 0 };
  }
  const supabase = db();
  const [creditBalance, friendEligible] = await Promise.all([
    balanceOf(supabase, userId),
    friendIsEligible(supabase, userId),
  ]);
  const adjustment = applyServiceFeeAdjustment({
    enabled: true,
    serviceFee,
    grandTotal: Math.max(serviceFee, 1),
    rent: 0,
    cleaningFee: 0,
    friendEligible,
    creditBalance,
  });
  return {
    enabled: true,
    creditsApplied: adjustment.creditsApplied,
    friendDiscount: adjustment.friendDiscount,
    creditBalance,
  };
}

function maskEmail(email: string): string {
  if (!email || !email.includes('@')) return email || '';
  const [user, domain] = email.split('@');
  if (user.length <= 2) return `${user[0] || '*'}***@${domain}`;
  return `${user.slice(0, 2)}***@${domain}`;
}

export type UserInviteRecord = {
  id: string;
  referredUserId: string;
  name: string;
  emailMasked: string | null;
  role: 'Host' | 'Traveler';
  createdAt: string;
  completedAt: string | null;
  status: 'pending' | 'completed' | 'void';
  hasBooking: boolean;
  bookingId: string | null;
  rewardCredits: number;
  pendingCredits: number;
};

async function listInvitesForUser(supabase: SupabaseClient, userId: string): Promise<UserInviteRecord[]> {
  try {
    const { data: rows, error } = await supabase
      .from('referrals')
      .select('id, referred_user_id, code, status, booking_id, created_at, completed_at')
      .eq('referrer_user_id', userId)
      .not('referred_user_id', 'is', null)
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) {
      if (quiet(error)) return [];
      console.warn('[referrals] listInvitesForUser error:', error.message);
      return [];
    }
    if (!rows || rows.length === 0) return [];

    const userIds = rows.map((r) => r.referred_user_id).filter(Boolean);
    const { data: profiles } = await supabase
      .from('profiles')
      .select('id, full_name, email, role')
      .in('id', userIds);

    const profileMap = new Map((profiles || []).map((p) => [p.id, p]));

    return rows.map((r) => {
      const prof = profileMap.get(r.referred_user_id);
      const email = prof?.email || '';
      const fullName = prof?.full_name?.trim() || '';
      const displayName = fullName || (email ? maskEmail(email) : 'Invited Member');
      const role = prof?.role === 'host' ? 'Host' : 'Traveler';

      return {
        id: r.id,
        referredUserId: r.referred_user_id,
        name: displayName,
        emailMasked: email ? maskEmail(email) : null,
        role: role as 'Host' | 'Traveler',
        createdAt: r.created_at,
        completedAt: r.completed_at,
        status: (r.status || 'pending') as 'pending' | 'completed' | 'void',
        hasBooking: Boolean(r.booking_id),
        bookingId: r.booking_id,
        rewardCredits: r.status === 'completed' ? config.referralRewardCredits : 0,
        pendingCredits: r.status === 'pending' ? config.referralRewardCredits : 0,
      };
    });
  } catch (err) {
    console.warn('[referrals] listInvitesForUser caught error:', err);
    return [];
  }
}

export async function getAccountSummary(user: {
  id: string;
  email?: string | null;
  created_at?: string | null;
  user_metadata?: { referral_code?: string };
  cookieCode?: string | null;
}) {
  if (!isReferralAffiliateEnabled()) return { enabled: false as const };
  const link = await ensureReferralLink(user.id);
  const code = normalizeCode(user.user_metadata?.referral_code || user.cookieCode || '');
  if (code) {
    try {
      await claimReferralCode({
        userId: user.id,
        email: user.email || '',
        code,
        createdAt: user.created_at,
      });
    } catch (error) {
      console.warn('[referrals] claim skipped', error);
    }
  }
  try {
    await settleMatureRewards({ userId: user.id });
  } catch (error) {
    console.warn('[referrals] settle skipped', error);
  }
  const supabase = db();
  const creditBalance = await balanceOf(supabase, user.id);
  const affiliate = await affiliateSummaryForEmail(normalizeEmail(user.email));
  const invites = await listInvitesForUser(supabase, user.id);

  const totalInvited = invites.length;
  const completedCount = invites.filter((i) => i.status === 'completed').length;
  const pendingCount = invites.filter((i) => i.status === 'pending').length;
  const totalCreditsEarned = completedCount * config.referralRewardCredits;

  return {
    enabled: true as const,
    code: link?.code || '',
    link: link?.link || '',
    hostLink: link?.hostLink || (link?.code ? `${link.link}?type=host` : ''),
    creditBalance,
    creditValueUsd: config.creditValueUsd,
    rewardCredits: config.referralRewardCredits,
    friendDiscountUsd: config.friendServiceFeeDiscountUsd,
    stats: {
      totalInvited,
      completedStays: completedCount,
      pendingStays: pendingCount,
      totalCreditsEarned,
      creditBalance,
    },
    invites,
    affiliate,
  };
}

async function affiliateSummaryForEmail(email: string) {
  if (!email) return null;
  const supabase = db();
  try {
    const { data: affiliate, error } = await supabase
      .from('affiliates')
      .select('id, name, code, link, status, email')
      .ilike('email', email)
      .maybeSingle();
    if (error || !affiliate || affiliate.status !== 'active') return null;

    const [conversionsRes, clicksRes] = await Promise.all([
      supabase
        .from('affiliate_conversions')
        .select('booking_id, rent_amount, commission_amount, status, stay_completed_at')
        .eq('affiliate_id', affiliate.id)
        .order('stay_completed_at', { ascending: false })
        .limit(20),
      supabase
        .from('affiliate_clicks')
        .select('id', { count: 'exact', head: true })
        .eq('affiliate_id', affiliate.id),
    ]);

    const conversions = conversionsRes.data || [];
    const validConversions = conversions.filter((row) => row.status !== 'void');
    const earned = roundMoney(
      validConversions.reduce((sum, row) => sum + (Number(row.commission_amount) || 0), 0)
    );
    const pendingConversions = conversions.filter((row) => row.status === 'pending');
    const pendingCommission = roundMoney(
      pendingConversions.reduce((sum, row) => sum + (Number(row.commission_amount) || 0), 0)
    );

    return {
      code: affiliate.code as string,
      link: (affiliate.link as string) || affiliateLinkForCode(affiliate.code),
      commissionEarned: earned,
      pendingCommission,
      clicksCount: clicksRes.count ?? 0,
      conversionsCount: validConversions.length,
      status: affiliate.status as string,
    };
  } catch (err) {
    console.warn('[referrals] affiliateSummaryForEmail caught error:', err);
    return null;
  }
}

export async function attachReferralToNewBooking(params: {
  bookingId: string;
  affiliateCookie: string | null;
  serviceFee: number;
  rent: number;
  cleaningFee: number;
  grandTotal: number;
}): Promise<void> {
  if (!isReferralAffiliateEnabled()) return;
  const supabase = db();
  const { data: booking, error: bookingError } = await supabase
    .from('bookings')
    .select('id, user_id, guest_email, total_price, created_at')
    .eq('id', params.bookingId)
    .maybeSingle();
  if (bookingError || !booking) return;
  const quote = {
    platformFee: params.serviceFee,
    totalRent: params.rent,
    cleaningFee: params.cleaningFee,
    grandTotal: params.grandTotal,
  };
  const userId = String(booking.user_id);

  const { data: existingMarkers } = await supabase
    .from('referral_credits')
    .select('status, used_amount')
    .eq('user_id', userId)
    .in('status', [`spent:${params.bookingId}`, `offer:${params.bookingId}`]);
  if ((existingMarkers || []).length > 0) return;

  const creditBalance = await balanceOf(supabase, userId);
  const friendEligible = await friendIsEligible(supabase, userId, params.bookingId);
  const adjustment = applyServiceFeeAdjustment({
    enabled: true,
    serviceFee: quote.platformFee,
    grandTotal: Number(booking.total_price) || quote.grandTotal,
    rent: quote.totalRent,
    cleaningFee: quote.cleaningFee,
    friendEligible,
    creditBalance,
  });

  if (adjustment.creditsApplied > 0) {
    const rows = await loadCreditRows(supabase, userId);
    const spent = applyCreditsFifo(rows.map(toLot), adjustment.creditsApplied, new Date());
    await persistLots(supabase, rows, spent.lots);
    await supabase.from('referral_credits').insert({
      user_id: userId,
      amount: 0,
      source_referral_id: null,
      expires_at: creditExpiresAt(new Date()),
      used_amount: adjustment.creditsApplied,
      status: `spent:${params.bookingId}`,
    });
  }

  if (adjustment.friendDiscount > 0) {
    const { data: referral } = await supabase
      .from('referrals')
      .select('id')
      .eq('referred_user_id', userId)
      .maybeSingle();
    await supabase.from('referral_credits').insert({
      user_id: userId,
      amount: 0,
      source_referral_id: referral?.id || null,
      expires_at: creditExpiresAt(new Date()),
      used_amount: adjustment.friendDiscount,
      status: `offer:${params.bookingId}`,
    });
  }

  if (friendEligible || adjustment.friendDiscount > 0) {
    await supabase
      .from('referrals')
      .update({ booking_id: params.bookingId })
      .eq('referred_user_id', userId)
      .eq('status', 'pending')
      .is('booking_id', null);
  }

  await attributeAffiliate(supabase, {
    bookingId: params.bookingId,
    guestEmail: normalizeEmail(booking.guest_email),
    rent: quote.totalRent,
    bookedAt: new Date(booking.created_at || Date.now()),
    cookie: params.affiliateCookie,
  });
}

async function attributeAffiliate(
  supabase: SupabaseClient,
  params: {
    bookingId: string;
    guestEmail: string;
    rent: number;
    bookedAt: Date;
    cookie: string | null;
  }
) {
  const parsed = parseAffiliateCookie(params.cookie);
  if (!parsed) return;
  const { data: affiliate } = await supabase
    .from('affiliates')
    .select('id, email, status')
    .eq('id', parsed.affiliateId)
    .maybeSingle();
  if (!affiliate || affiliate.status !== 'active') return;
  const selfBooking = normalizeEmail(affiliate.email) === params.guestEmail && params.guestEmail !== '';
  const commission = affiliateCommissionForBooking({
    rent: params.rent,
    clickedAt: parsed.clickedAt,
    bookedAt: params.bookedAt,
    selfBooking,
    cancelledOrRefunded: false,
    checkoutPassed: true,
  });
  // checkoutPassed is forced true here so the window/self checks run.
  // The row stays pending until the stay actually completes, and a
  // self-booking or a stale click stores a zero commission void row? Spec
  // wants $0, so we simply do not insert a payable conversion.
  if (selfBooking || commission <= 0) return;
  const { error } = await supabase.from('affiliate_conversions').insert({
    affiliate_id: affiliate.id,
    booking_id: params.bookingId,
    rent_amount: roundMoney(params.rent),
    commission_amount: commission,
    status: 'pending',
    stay_completed_at: null,
  });
  if (error && !/duplicate|unique/i.test(error.message || '') && !quiet(error)) {
    throw error;
  }
}

export async function guestChargeAmount(bookingId: string, bookingTotal: number): Promise<number> {
  const total = Number(bookingTotal);
  if (!isReferralAffiliateEnabled()) return total;
  try {
    const supabase = db();
    const { data, error } = await supabase
      .from('referral_credits')
      .select('used_amount, status')
      .in('status', [`spent:${bookingId}`, `offer:${bookingId}`]);
    if (error || !data) return total;
    const off = roundMoney(data.reduce((sum, row) => sum + (Number(row.used_amount) || 0), 0));
    if (off <= 0) return total;
    return roundMoney(Math.max(0, total - off));
  } catch (error) {
    console.warn('[referrals] charge lookup skipped', error);
    return total;
  }
}

export async function adjustmentForBooking(bookingId: string): Promise<{
  enabled: boolean;
  creditsApplied: number;
  friendDiscount: number;
}> {
  if (!isReferralAffiliateEnabled()) {
    return { enabled: false, creditsApplied: 0, friendDiscount: 0 };
  }
  const supabase = db();
  const { data, error } = await supabase
    .from('referral_credits')
    .select('used_amount, status')
    .in('status', [`spent:${bookingId}`, `offer:${bookingId}`]);
  if (error || !data) return { enabled: true, creditsApplied: 0, friendDiscount: 0 };
  let creditsApplied = 0;
  let friendDiscount = 0;
  for (const row of data) {
    const amount = Number(row.used_amount) || 0;
    if (String(row.status).startsWith('spent:')) creditsApplied += amount;
    if (String(row.status).startsWith('offer:')) friendDiscount += amount;
  }
  return {
    enabled: true,
    creditsApplied: roundMoney(creditsApplied),
    friendDiscount: roundMoney(friendDiscount),
  };
}

export async function onBookingCancelledOrRefunded(bookingId: string): Promise<void> {
  if (!isReferralAffiliateEnabled()) return;
  const supabase = db();
  const { data: booking } = await supabase
    .from('bookings')
    .select('id, user_id')
    .eq('id', bookingId)
    .maybeSingle();
  if (!booking) return;
  const userId = String(booking.user_id);
  const rows = await loadCreditRows(supabase, userId);
  const spent = rows.find((row) => row.status === `spent:${bookingId}`);
  if (spent) {
    const restored = restoreCreditsFifo(rows.map(toLot), Number(spent.used_amount) || 0, new Date());
    await persistLots(supabase, rows, restored);
    await supabase.from('referral_credits').update({ status: 'void' }).eq('id', spent.id);
  }
  await supabase
    .from('referral_credits')
    .update({ status: 'void' })
    .eq('status', `offer:${bookingId}`);

  const { data: referral } = await supabase
    .from('referrals')
    .select('id, status, booking_id')
    .eq('booking_id', bookingId)
    .maybeSingle();
  if (referral && referral.status === 'pending') {
    await supabase
      .from('referrals')
      .update({ booking_id: null, status: 'pending' })
      .eq('id', referral.id);
  }
  if (referral && referral.status === 'completed') {
    const { data: grants } = await supabase
      .from('referral_credits')
      .select('id, amount, used_amount, status')
      .eq('source_referral_id', referral.id)
      .in('status', ['available', 'used']);
    for (const grant of grants || []) {
      const used = Number(grant.used_amount) || 0;
      await supabase
        .from('referral_credits')
        .update({
          amount: used,
          status: used > 0 ? 'used' : 'void',
        })
        .eq('id', grant.id);
    }
    await supabase.from('referrals').update({ status: 'void' }).eq('id', referral.id);
  }

  const { data: conversion } = await supabase
    .from('affiliate_conversions')
    .select('id, status, commission_amount, affiliate_id')
    .eq('booking_id', bookingId)
    .maybeSingle();
  if (!conversion || conversion.status === 'void' || conversion.status === 'paid') return;
  await supabase.from('affiliate_conversions').update({ status: 'void' }).eq('id', conversion.id);
  if (String(conversion.status).startsWith('payout:')) {
    const payoutId = String(conversion.status).slice('payout:'.length);
    const { data: payout } = await supabase
      .from('affiliate_payouts')
      .select('id, amount, status')
      .eq('id', payoutId)
      .maybeSingle();
    if (payout && payout.status === 'pending') {
      const next = roundMoney((Number(payout.amount) || 0) - (Number(conversion.commission_amount) || 0));
      if (next <= 0 || !canOpenPayout(next)) {
        await supabase.from('affiliate_payouts').delete().eq('id', payoutId);
        await supabase
          .from('affiliate_conversions')
          .update({ status: 'payable' })
          .eq('status', `payout:${payoutId}`);
      } else {
        await supabase.from('affiliate_payouts').update({ amount: next }).eq('id', payoutId);
      }
    }
  }
}

export async function settleMatureRewards(opts?: { userId?: string }): Promise<void> {
  if (!isReferralAffiliateEnabled()) return;
  const supabase = db();
  const now = new Date();

  let referralQuery = supabase
    .from('referrals')
    .select('id, referrer_user_id, referred_user_id, status, booking_id')
    .eq('status', 'pending')
    .not('booking_id', 'is', null);
  if (opts?.userId) {
    referralQuery = referralQuery.or(
      `referrer_user_id.eq.${opts.userId},referred_user_id.eq.${opts.userId}`
    );
  }
  const { data: pending, error } = await referralQuery.limit(100);
  if (error) {
    if (quiet(error)) return;
    throw error;
  }

  for (const referral of pending || []) {
    if (!referral.booking_id) continue;
    const { data: booking } = await supabase
      .from('bookings')
      .select('id, status, payment_status, check_out')
      .eq('id', referral.booking_id)
      .maybeSingle();
    if (!booking) continue;
    const cancelled = isCancelledOrRefunded(String(booking.status || ''), String(booking.payment_status || ''));
    if (cancelled) {
      await onBookingCancelledOrRefunded(String(booking.id));
      continue;
    }
    const reward = rewardCreditsForCompletedStay({
      cancelledOrRefunded: false,
      checkoutPassed: checkoutDatePassed(String(booking.check_out || ''), now),
      alreadyRewarded: false,
      paid: String(booking.payment_status || '') === 'paid',
    });
    if (reward <= 0) continue;
    const { data: existingGrant } = await supabase
      .from('referral_credits')
      .select('id')
      .eq('source_referral_id', referral.id)
      .gt('amount', 0)
      .maybeSingle();
    if (existingGrant?.id) {
      await supabase
        .from('referrals')
        .update({ status: 'completed', completed_at: now.toISOString() })
        .eq('id', referral.id);
      continue;
    }
    await supabase.from('referral_credits').insert({
      user_id: referral.referrer_user_id,
      amount: reward,
      source_referral_id: referral.id,
      expires_at: creditExpiresAt(now),
      used_amount: 0,
      status: 'available',
    });
    await supabase
      .from('referrals')
      .update({ status: 'completed', completed_at: now.toISOString() })
      .eq('id', referral.id);
  }

  const { data: conversions, error: conversionError } = await supabase
    .from('affiliate_conversions')
    .select('id, affiliate_id, booking_id, rent_amount, commission_amount, status')
    .eq('status', 'pending')
    .limit(200);
  if (conversionError) {
    if (quiet(conversionError)) return;
    throw conversionError;
  }
  for (const conversion of conversions || []) {
    const { data: booking } = await supabase
      .from('bookings')
      .select('status, payment_status, check_out, guest_email')
      .eq('id', conversion.booking_id)
      .maybeSingle();
    if (!booking) continue;
    const cancelled = isCancelledOrRefunded(String(booking.status || ''), String(booking.payment_status || ''));
    if (cancelled) {
      await onBookingCancelledOrRefunded(String(conversion.booking_id));
      continue;
    }
    const { data: affiliate } = await supabase
      .from('affiliates')
      .select('email')
      .eq('id', conversion.affiliate_id)
      .maybeSingle();
    const commission = affiliateCommissionForBooking({
      rent: Number(conversion.rent_amount) || 0,
      clickedAt: new Date(now.getTime() - 1000),
      bookedAt: now,
      selfBooking: normalizeEmail(affiliate?.email) === normalizeEmail(booking.guest_email),
      cancelledOrRefunded: false,
      checkoutPassed: checkoutDatePassed(String(booking.check_out || ''), now),
    });
    if (!checkoutDatePassed(String(booking.check_out || ''), now)) continue;
    if (String(booking.payment_status || '') !== 'paid') continue;
    if (commission <= 0) {
      await supabase.from('affiliate_conversions').update({ status: 'void', commission_amount: 0 }).eq('id', conversion.id);
      continue;
    }
    await supabase
      .from('affiliate_conversions')
      .update({
        status: 'payable',
        commission_amount: commission,
        stay_completed_at: now.toISOString(),
      })
      .eq('id', conversion.id);
  }

  await openReadyPayouts(supabase);
}

async function openReadyPayouts(supabase: SupabaseClient) {
  const { data: payable, error } = await supabase
    .from('affiliate_conversions')
    .select('id, affiliate_id, commission_amount, stay_completed_at, status')
    .eq('status', 'payable')
    .limit(500);
  if (error || !payable?.length) return;
  const groups = new Map<string, typeof payable>();
  for (const row of payable) {
    const key = `${row.affiliate_id}|${payoutPeriod(row.stay_completed_at || new Date().toISOString())}`;
    const list = groups.get(key) || [];
    list.push(row);
    groups.set(key, list);
  }
  for (const [key, rows] of groups) {
    const [affiliateId, period] = key.split('|');
    const amount = roundMoney(rows.reduce((sum, row) => sum + (Number(row.commission_amount) || 0), 0));
    if (!canOpenPayout(amount)) continue;
    const { data: existing } = await supabase
      .from('affiliate_payouts')
      .select('id')
      .eq('affiliate_id', affiliateId)
      .eq('period', period)
      .eq('status', 'pending')
      .maybeSingle();
    if (existing?.id) continue;
    const { data: payout, error: insertError } = await supabase
      .from('affiliate_payouts')
      .insert({
        affiliate_id: affiliateId,
        amount,
        period,
        status: 'pending',
        paid_at: null,
      })
      .select('id')
      .single();
    if (insertError || !payout?.id) continue;
    await supabase
      .from('affiliate_conversions')
      .update({ status: `payout:${payout.id}` })
      .in(
        'id',
        rows.map((row) => row.id)
      );
  }
}

export async function recordAffiliateClick(params: {
  code: string;
  ip: string;
  userAgent: string;
}): Promise<{ affiliateId: string; cookieValue: string; link: string } | null> {
  if (!isReferralAffiliateEnabled()) return null;
  const code = normalizeCode(params.code);
  const supabase = db();
  const { data: affiliate, error } = await supabase
    .from('affiliates')
    .select('id, status, code')
    .eq('code', code)
    .maybeSingle();
  if (error || !affiliate || affiliate.status !== 'active') return null;
  const clickedAt = new Date();
  await supabase.from('affiliate_clicks').insert({
    affiliate_id: affiliate.id,
    clicked_at: clickedAt.toISOString(),
    ip_hash: hashIp(params.ip || 'unknown'),
    user_agent: params.userAgent.slice(0, 300),
  });
  return {
    affiliateId: affiliate.id,
    cookieValue: `${affiliate.id}.${clickedAt.getTime()}`,
    link: affiliateLinkForCode(affiliate.code),
  };
}

export async function lookupReferralCode(code: string): Promise<string | null> {
  if (!isReferralAffiliateEnabled()) return null;
  const normalized = normalizeCode(code);
  if (!normalized) return null;
  const supabase = db();
  try {
    const { data } = await supabase
      .from('referrals')
      .select('code')
      .eq('code', normalized)
      .is('referred_user_id', null)
      .maybeSingle();
    if (data?.code) return data.code;
  } catch (err) {
    console.warn('[referrals] lookupReferralCode query failed', err);
  }
  return normalized.length >= 4 ? normalized : null;
}

export async function createAffiliate(params: { name: string; email: string }) {
  if (!isReferralAffiliateEnabled()) return { error: 'Referral and affiliate is off.' };
  const name = params.name.trim();
  const email = normalizeEmail(params.email);
  if (!name || !email.includes('@')) return { error: 'Name and a valid email are required.' };
  const supabase = db();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = makeCode();
    const link = affiliateLinkForCode(code);
    const { data, error } = await supabase
      .from('affiliates')
      .insert({ name, email, code, link, status: 'active' })
      .select('id, name, email, code, link, status, created_at')
      .single();
    if (!error && data) return { affiliate: data };
    if (error && /affiliates_email|email/i.test(error.message || '')) {
      return { error: 'An affiliate with that email already exists.' };
    }
    if (error && !/duplicate|unique/i.test(error.message || '')) {
      return { error: error.message };
    }
  }
  return { error: 'Could not create a unique affiliate code.' };
}

export async function adminAffiliateBoard() {
  if (!isReferralAffiliateEnabled()) return { enabled: false as const, rows: [] };
  await settleMatureRewards();
  const supabase = db();
  const { data: affiliates, error } = await supabase
    .from('affiliates')
    .select('id, name, email, code, link, status, created_at')
    .order('created_at', { ascending: false });
  if (error) {
    if (quiet(error)) return { enabled: true as const, rows: [], payouts: [] };
    throw error;
  }
  const ids = (affiliates || []).map((row) => row.id);
  const [{ data: clicks }, { data: conversions }, { data: payouts }] = await Promise.all([
    ids.length
      ? supabase.from('affiliate_clicks').select('affiliate_id').in('affiliate_id', ids)
      : Promise.resolve({ data: [] }),
    ids.length
      ? supabase
          .from('affiliate_conversions')
          .select('affiliate_id, commission_amount, status')
          .in('affiliate_id', ids)
      : Promise.resolve({ data: [] }),
    ids.length
      ? supabase
          .from('affiliate_payouts')
          .select('id, affiliate_id, amount, period, status, paid_at')
          .in('affiliate_id', ids)
          .order('period', { ascending: false })
      : Promise.resolve({ data: [] }),
  ]);
  const rows = (affiliates || []).map((affiliate) => {
    const clickCount = (clicks || []).filter((row) => row.affiliate_id === affiliate.id).length;
    const mine = (conversions || []).filter((row) => row.affiliate_id === affiliate.id);
    const bookings = mine.filter((row) => row.status !== 'void').length;
    const owed = roundMoney(
      mine
        .filter((row) => row.status === 'payable' || String(row.status).startsWith('payout:'))
        .reduce((sum, row) => sum + (Number(row.commission_amount) || 0), 0)
    );
    const latest = (payouts || []).find((row) => row.affiliate_id === affiliate.id);
    return {
      ...affiliate,
      clicks: clickCount,
      bookings,
      commissionOwed: owed,
      payoutStatus: latest ? latest.status : owed > 0 && !canOpenPayout(owed) ? 'below_minimum' : 'none',
    };
  });
  return { enabled: true as const, rows, payouts: payouts || [] };
}

export async function markAffiliatePayoutPaid(payoutId: string) {
  if (!isReferralAffiliateEnabled()) return { error: 'Referral and affiliate is off.' };
  const supabase = db();
  const { data: payout } = await supabase
    .from('affiliate_payouts')
    .select('id, status')
    .eq('id', payoutId)
    .maybeSingle();
  if (!payout) return { error: 'Payout not found.' };
  if (payout.status === 'paid') return { ok: true };
  const { error } = await supabase
    .from('affiliate_payouts')
    .update({ status: 'paid', paid_at: new Date().toISOString() })
    .eq('id', payoutId);
  if (error) return { error: error.message };
  await supabase
    .from('affiliate_conversions')
    .update({ status: 'paid' })
    .eq('status', `payout:${payoutId}`);
  return { ok: true };
}

export async function recordReferralShare(params: {
  userId: string;
  channel?: string | null;
  linkType?: string | null;
  sharedUrl?: string | null;
}) {
  if (!isReferralAffiliateEnabled()) {
    return { enabled: false as const, recorded: false };
  }
  const ensured = await ensureReferralLink(params.userId);
  if (!ensured?.code) {
    return { enabled: true as const, recorded: false };
  }

  const supabase = db();
  const { data: linkRow } = await supabase
    .from('referrals')
    .select('id, code, status')
    .eq('referrer_user_id', params.userId)
    .is('referred_user_id', null)
    .maybeSingle();

  if (linkRow?.id && linkRow.status === 'link') {
    await supabase
      .from('referrals')
      .update({ status: 'shared' })
      .eq('id', linkRow.id)
      .eq('status', 'link');
  }

  const channel = (params.channel || 'copy_link').trim().slice(0, 40);
  const linkType = (params.linkType || 'guest').trim().slice(0, 20);
  const sharedUrl = (params.sharedUrl || ensured.link).trim().slice(0, 500);

  const { error } = await supabase.from('referral_link_events').insert({
    referral_id: linkRow?.id || null,
    referrer_user_id: params.userId,
    code: linkRow?.code || ensured.code,
    event_type: 'shared',
    channel,
    link_type: linkType,
    shared_url: sharedUrl,
  });

  if (error && !quiet(error)) {
    console.warn('[referrals] recordReferralShare event insert:', error.message);
  }

  return {
    enabled: true as const,
    recorded: true,
    code: linkRow?.code || ensured.code,
    link: ensured.link,
    hostLink: ensured.hostLink,
  };
}

export async function recordReferralClick(params: {
  code: string;
  linkType?: string | null;
  ip?: string | null;
  userAgent?: string | null;
}) {
  if (!isReferralAffiliateEnabled()) return;
  const code = normalizeCode(params.code);
  if (!code) return;
  const supabase = db();

  const { data: linkRow, error: linkErr } = await supabase
    .from('referrals')
    .select('id, referrer_user_id, code')
    .eq('code', code)
    .is('referred_user_id', null)
    .maybeSingle();

  if (linkErr || !linkRow?.referrer_user_id) return;

  const { error } = await supabase.from('referral_link_events').insert({
    referral_id: linkRow.id,
    referrer_user_id: linkRow.referrer_user_id,
    code: linkRow.code,
    event_type: 'clicked',
    channel: 'visit',
    link_type: (params.linkType || 'guest').trim().slice(0, 20),
    ip_hash: hashIp(params.ip || 'unknown'),
    user_agent: (params.userAgent || '').slice(0, 300),
  });

  if (error && !quiet(error)) {
    console.warn('[referrals] recordReferralClick insert:', error.message);
  }
}

export type AdminReferralUserInfo = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  whatsapp: string | null;
  role: string;
  createdAt: string | null;
};

export type AdminReferralUsageRow = {
  id: string;
  referredUserId: string;
  name: string;
  email: string;
  phone: string | null;
  role: string;
  status: string;
  bookingId: string | null;
  bookingStatus: string | null;
  bookingPaymentStatus: string | null;
  bookingTotal: number | null;
  checkIn: string | null;
  checkOut: string | null;
  createdAt: string;
  completedAt: string | null;
};

export type AdminReferralLinkRow = {
  id: string;
  code: string;
  guestLink: string;
  hostLink: string;
  linkStatus: 'used' | 'unused';
  isUsed: boolean;
  isShared: boolean;
  rawStatus: string;
  createdAt: string;
  shareCount: number;
  clickCount: number;
  lastSharedAt: string | null;
  lastShareChannel: string | null;
  lastShareLinkType: string | null;
  usageCount: number;
  pendingCount: number;
  completedCount: number;
  voidCount: number;
  totalCreditsAwarded: number;
  initiator: AdminReferralUserInfo;
  usages: AdminReferralUsageRow[];
};

async function loadAdminUserDirectory(supabase: SupabaseClient, userIds: string[]) {
  const map = new Map<string, AdminReferralUserInfo>();
  if (userIds.length === 0) return map;

  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));

  const { data: profiles } = await supabase
    .from('profiles')
    .select('id, full_name, email, phone, whatsapp, role, created_at')
    .in('id', uniqueIds);

  for (const p of profiles || []) {
    map.set(String(p.id), {
      id: String(p.id),
      name: (p.full_name || '').trim() || (p.email || 'Unknown user'),
      email: p.email || '',
      phone: p.phone || null,
      whatsapp: p.whatsapp || null,
      role: p.role || 'traveller',
      createdAt: p.created_at || null,
    });
  }

  // Fill any gaps (users without a complete profiles row) from Supabase Auth admin
  const missingOrIncomplete = uniqueIds.filter((id) => {
    const entry = map.get(id);
    return !entry || !entry.email || entry.name === 'Unknown user';
  });

  if (missingOrIncomplete.length > 0) {
    const needed = new Set(missingOrIncomplete);
    try {
      let page = 1;
      const perPage = 200;
      while (page <= 5 && needed.size > 0) {
        const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
        if (error || !data?.users?.length) break;
        for (const u of data.users) {
          if (!needed.has(u.id)) continue;
          needed.delete(u.id);
          const existing = map.get(u.id);
          const meta = (u.user_metadata || {}) as Record<string, unknown>;
          const metaName = typeof meta.full_name === 'string' ? meta.full_name.trim() : '';
          const metaPhone = typeof meta.phone === 'string' ? meta.phone.trim() : null;
          const metaRole = typeof meta.role === 'string' ? meta.role : 'traveller';
          map.set(u.id, {
            id: u.id,
            name: existing?.name && existing.name !== 'Unknown user'
              ? existing.name
              : metaName || u.email || 'Unknown user',
            email: existing?.email || u.email || '',
            phone: existing?.phone || u.phone || metaPhone || null,
            whatsapp: existing?.whatsapp || null,
            role: existing?.role || metaRole,
            createdAt: existing?.createdAt || u.created_at || null,
          });
        }
        if (data.users.length < perPage) break;
        page += 1;
      }
    } catch (err) {
      console.warn('[referrals] loadAdminUserDirectory auth lookup:', err);
    }
  }

  return map;
}

export async function adminReferralsBoard() {
  if (!isReferralAffiliateEnabled()) {
    return {
      enabled: false as const,
      rows: [] as AdminReferralLinkRow[],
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
    };
  }

  try {
    await settleMatureRewards();
  } catch (err) {
    console.warn('[referrals] adminReferralsBoard settle skipped:', err);
  }

  const supabase = db();
  const { data: referralRows, error } = await supabase
    .from('referrals')
    .select('id, referrer_user_id, referred_user_id, code, status, booking_id, created_at, completed_at')
    .order('created_at', { ascending: false })
    .limit(2000);

  if (error) {
    if (quiet(error)) {
      return {
        enabled: true as const,
        rows: [] as AdminReferralLinkRow[],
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
      };
    }
    throw error;
  }

  const allReferrals = referralRows || [];
  const linkRows = allReferrals.filter((r) => !r.referred_user_id);
  const claimRows = allReferrals.filter((r) => Boolean(r.referred_user_id));

  const userIds = allReferrals.flatMap((r) =>
    [r.referrer_user_id, r.referred_user_id].filter((id): id is string => Boolean(id))
  );
  const bookingIds = Array.from(
    new Set(claimRows.map((r) => r.booking_id).filter((id): id is string => Boolean(id)))
  );
  const claimIds = claimRows.map((r) => r.id);

  const [userDirectory, bookingsRes, creditsRes, eventsRes] = await Promise.all([
    loadAdminUserDirectory(supabase, userIds),
    bookingIds.length > 0
      ? supabase
          .from('bookings')
          .select('id, status, payment_status, total_price, check_in, check_out')
          .in('id', bookingIds)
      : Promise.resolve({ data: [] }),
    claimIds.length > 0
      ? supabase
          .from('referral_credits')
          .select('source_referral_id, amount')
          .in('source_referral_id', claimIds)
          .gt('amount', 0)
      : Promise.resolve({ data: [] }),
    supabase
      .from('referral_link_events')
      .select('id, referrer_user_id, code, event_type, channel, link_type, created_at')
      .order('created_at', { ascending: false })
      .limit(5000),
  ]);

  const bookingMap = new Map(
    (bookingsRes.data || []).map((b) => [String(b.id), b])
  );
  const creditByReferralId = new Map<string, number>();
  for (const c of creditsRes.data || []) {
    if (!c.source_referral_id) continue;
    const key = String(c.source_referral_id);
    creditByReferralId.set(key, (creditByReferralId.get(key) || 0) + (Number(c.amount) || 0));
  }

  const eventsByKey = new Map<
    string,
    {
      shareCount: number;
      clickCount: number;
      lastSharedAt: string | null;
      lastShareChannel: string | null;
      lastShareLinkType: string | null;
    }
  >();

  if (!eventsRes.error || !quiet(eventsRes.error)) {
    for (const ev of eventsRes.data || []) {
      const key = `${ev.referrer_user_id}|${normalizeCode(ev.code)}`;
      const entry = eventsByKey.get(key) || {
        shareCount: 0,
        clickCount: 0,
        lastSharedAt: null,
        lastShareChannel: null,
        lastShareLinkType: null,
      };
      if (ev.event_type === 'shared') {
        entry.shareCount += 1;
        if (!entry.lastSharedAt) {
          entry.lastSharedAt = ev.created_at;
          entry.lastShareChannel = ev.channel || null;
          entry.lastShareLinkType = ev.link_type || null;
        }
      } else if (ev.event_type === 'clicked') {
        entry.clickCount += 1;
      }
      eventsByKey.set(key, entry);
    }
  }

  // Group link rows + ensure any claim without a parent link row still appears
  const linkByKey = new Map<string, (typeof allReferrals)[number]>();
  for (const linkRow of linkRows) {
    const key = `${linkRow.referrer_user_id}|${normalizeCode(linkRow.code)}`;
    if (!linkByKey.has(key)) {
      linkByKey.set(key, linkRow);
    }
  }

  const claimsByKey = new Map<string, (typeof allReferrals)>();
  for (const claim of claimRows) {
    const key = `${claim.referrer_user_id}|${normalizeCode(claim.code)}`;
    const list = claimsByKey.get(key) || [];
    list.push(claim);
    claimsByKey.set(key, list);
    if (!linkByKey.has(key)) {
      linkByKey.set(key, {
        ...claim,
        referred_user_id: null,
        status: 'shared',
        booking_id: null,
      });
    }
  }

  const rows: AdminReferralLinkRow[] = [];
  for (const [key, linkRow] of linkByKey) {
    const code = normalizeCode(linkRow.code);
    const referrerId = String(linkRow.referrer_user_id);
    const initiator: AdminReferralUserInfo = userDirectory.get(referrerId) || {
      id: referrerId,
      name: 'Unknown user',
      email: '',
      phone: null,
      whatsapp: null,
      role: 'traveller',
      createdAt: null,
    };

    const claims = claimsByKey.get(key) || [];
    const usages: AdminReferralUsageRow[] = claims.map((claim) => {
      const refId = String(claim.referred_user_id);
      const refUser = userDirectory.get(refId);
      const booking = claim.booking_id ? bookingMap.get(String(claim.booking_id)) : undefined;
      return {
        id: claim.id,
        referredUserId: refId,
        name: refUser?.name || 'Invited User',
        email: refUser?.email || '',
        phone: refUser?.phone || null,
        role: refUser?.role || 'traveller',
        status: claim.status || 'pending',
        bookingId: claim.booking_id || null,
        bookingStatus: booking?.status || null,
        bookingPaymentStatus: booking?.payment_status || null,
        bookingTotal: booking?.total_price != null ? Number(booking.total_price) : null,
        checkIn: booking?.check_in || null,
        checkOut: booking?.check_out || null,
        createdAt: claim.created_at,
        completedAt: claim.completed_at || null,
      };
    });

    const events = eventsByKey.get(key);
    const usageCount = usages.length;
    const pendingCount = usages.filter((u) => u.status === 'pending').length;
    const completedCount = usages.filter((u) => u.status === 'completed').length;
    const voidCount = usages.filter((u) => u.status === 'void').length;
    const totalCreditsAwarded = claims.reduce(
      (sum, c) => sum + (creditByReferralId.get(String(c.id)) || 0),
      0
    );

    const isUsed = usageCount > 0;
    const shareCount = events?.shareCount || 0;
    const clickCount = events?.clickCount || 0;
    const isShared = linkRow.status === 'shared' || shareCount > 0 || isUsed;

    rows.push({
      id: linkRow.id,
      code,
      guestLink: referralLinkForCode(code),
      hostLink: hostReferralLinkForCode(code),
      linkStatus: isUsed ? 'used' : 'unused',
      isUsed,
      isShared,
      rawStatus: linkRow.status || 'link',
      createdAt: linkRow.created_at,
      shareCount,
      clickCount,
      lastSharedAt: events?.lastSharedAt || null,
      lastShareChannel: events?.lastShareChannel || null,
      lastShareLinkType: events?.lastShareLinkType || null,
      usageCount,
      pendingCount,
      completedCount,
      voidCount,
      totalCreditsAwarded,
      initiator,
      usages,
    });
  }

  rows.sort((a, b) => {
    const aTime = new Date(a.lastSharedAt || a.createdAt).getTime();
    const bTime = new Date(b.lastSharedAt || b.createdAt).getTime();
    return bTime - aTime;
  });

  const stats = {
    totalLinks: rows.length,
    usedLinks: rows.filter((r) => r.isUsed).length,
    unusedLinks: rows.filter((r) => !r.isUsed).length,
    explicitlySharedLinks: rows.filter((r) => r.isShared).length,
    totalSignups: rows.reduce((sum, r) => sum + r.usageCount, 0),
    completedReferrals: rows.reduce((sum, r) => sum + r.completedCount, 0),
    pendingReferrals: rows.reduce((sum, r) => sum + r.pendingCount, 0),
    totalCreditsAwarded: rows.reduce((sum, r) => sum + r.totalCreditsAwarded, 0),
  };

  return { enabled: true as const, rows, stats };
}
