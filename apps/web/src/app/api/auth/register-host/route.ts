import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { isAdminEmail } from '@/lib/auth/isAdmin';
import { validateSignupPhone } from '@/lib/auth/phone';
import { validateSignupEmail } from '@/lib/auth/validateSignupEmail';
import { syncProfileFromAuthUser } from '@/lib/supabase/syncProfileFromAuthUser';

/**
 * Host signup: creates the account with a pre-confirmed email (admin client), so hosts
 * skip email verification. Called by `signUp` in AuthContext, which then signs the host in.
 * Does not enqueue admin host approval; listings are still moderated separately.
 */
export async function POST(req: NextRequest) {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !serviceKey || supabaseUrl === 'https://placeholder.supabase.co') {
      return NextResponse.json(
        { error: 'Host registration requires Supabase service role configuration.' },
        { status: 503 }
      );
    }

    const body = await req.json();
    const password = typeof body.password === 'string' ? body.password : '';
    const name = typeof body.name === 'string' ? body.name.trim() : '';

    const emailCheck = validateSignupEmail(
      typeof body.email === 'string' ? body.email : ''
    );
    if (!emailCheck.ok) {
      return NextResponse.json({ error: emailCheck.error }, { status: 400 });
    }
    const email = emailCheck.email;

    // Admin access is granted by email address, so never confirm one without proof of ownership.
    if (isAdminEmail(email)) {
      return NextResponse.json(
        { error: 'This email cannot be used to create a host account.' },
        { status: 403 }
      );
    }

    if (!password || !name) {
      return NextResponse.json(
        { error: 'Email, password, and name are required.' },
        { status: 400 }
      );
    }

    if (password.length < 6) {
      return NextResponse.json({ error: 'Password must be at least 6 characters.' }, { status: 400 });
    }

    let phone: string | undefined;
    if (typeof body.phone === 'string' && body.phone.trim()) {
      const phoneCheck = validateSignupPhone(body.phone);
      if (!phoneCheck.ok) {
        return NextResponse.json({ error: phoneCheck.error }, { status: 400 });
      }
      phone = phoneCheck.phone;
    }
    const referralCode =
      typeof body.referralCode === 'string' ? body.referralCode.trim().toUpperCase() : '';

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        full_name: name,
        role: 'host',
        ...(phone ? { phone } : {}),
        ...(referralCode ? { referral_code: referralCode } : {}),
      },
    });

    if (createError || !created.user) {
      const msg = createError?.message || 'Failed to create account';
      if (msg.toLowerCase().includes('already') || msg.toLowerCase().includes('registered')) {
        return NextResponse.json(
          { error: 'An account with this email already exists. Sign in or use a different email.' },
          { status: 409 }
        );
      }
      console.error('[register-host] createUser:', createError);
      return NextResponse.json({ error: msg }, { status: 400 });
    }

    await syncProfileFromAuthUser(created.user);

    return NextResponse.json({ success: true, userId: created.user.id });
  } catch (e: unknown) {
    console.error('[register-host]', e);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
