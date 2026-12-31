'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { useRouter, usePathname } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { getHeadersForAdminFetch } from '@/lib/supabase/adminSession';
import { createClient } from '@/lib/supabase/client';
import { isAdminUser } from '@/lib/auth/isAdmin';
import { isReferralAffiliateEnabledClient } from '@/lib/referrals/config';
import { loginUrlWithNext } from '@/lib/auth/safeReturnPath';
import {
  AdminHorizontalSlider,
  AdminVerticalSliderBar,
  useSyncedScrollSlider,
} from '@/components/admin/AdminScrollSlider';
import {
  LayoutDashboard,
  Users,
  Calendar,
  Star,
  FileText,
  MessageSquare,
  Settings,
  Search,
  Lock,
  Upload,
  ChevronDown,
  ChevronRight,
  LogOut,
  Globe,
  Leaf,
  Building,
  UserPlus,
  Image,
  Sparkles,
  CalendarClock,
  Mail,
  Accessibility,
  Menu,
  X,
  Share2,
} from 'lucide-react';

interface AdminLayoutProps {
  children: React.ReactNode;
}

interface NavItem {
  label: string;
  href?: string;
  icon: React.ReactNode;
  children?: NavItem[];
}

export function AdminLayout({ children }: AdminLayoutProps) {
  const { user, session, loading, signOut } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [expandedItems, setExpandedItems] = useState<string[]>([]);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [pendingPropertyCount, setPendingPropertyCount] = useState(0);
  const [pendingHostCount, setPendingHostCount] = useState(0);
  const [pendingPictureCount, setPendingPictureCount] = useState(0);
  const [pendingDispensaryCount, setPendingDispensaryCount] = useState(0);
  const sidebarNavRef = useRef<HTMLElement>(null);
  const activeQuickItemRef = useRef<HTMLAnchorElement>(null);

  const {
    scrollPos: navScrollPos,
    maxScroll: navMaxScroll,
    setSliderValue: setNavScrollPos,
    stepBy: stepNavScroll,
    remeasure: remeasureNav,
  } = useSyncedScrollSlider(sidebarNavRef, 'y', `${expandedItems.join(',')}:${mobileMenuOpen}`);

  useEffect(() => {
    if (loading) return;
    if (!user) {
      router.replace(loginUrlWithNext(pathname || '/admin'));
      return;
    }
    if (!isAdminUser(user)) {
      router.replace('/');
    }
  }, [user, loading, router, pathname]);

  useEffect(() => {
    // Keep Admin Reviews open when working in that section
    if (
      pathname.startsWith('/admin/reviews/add') ||
      pathname.startsWith('/admin/reviews/invite') ||
      pathname.startsWith('/admin/reviews/all') ||
      pathname.startsWith('/admin/reviews/pending')
    ) {
      setExpandedItems((prev) => (prev.includes('Admin Reviews') ? prev : [...prev, 'Admin Reviews']));
    }
    setMobileMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const raf = requestAnimationFrame(remeasureNav);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileMenuOpen, remeasureNav]);

  useEffect(() => {
    activeQuickItemRef.current?.scrollIntoView({
      behavior: 'smooth',
      inline: 'center',
      block: 'nearest',
    });
  }, [pathname]);

  const fetchPendingCounts = useCallback(async () => {
    try {
      const headers = await getHeadersForAdminFetch(session);
      if (!headers.Authorization) return;

      const response = await fetch('/api/admin/pending-counts', {
        headers: { ...headers },
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to fetch pending counts');
      }

      setPendingPropertyCount(data.listings?.pendingApproval ?? 0);
      setPendingHostCount(data.hosts?.pending ?? 0);
      setPendingPictureCount(data.profilePictures?.pending ?? 0);
      setPendingDispensaryCount(data.dispensaries?.pending ?? 0);
    } catch (error) {
      console.error('Error fetching pending counts:', error);
    }
  }, [session]);

  useEffect(() => {
    if (!user || !isAdminUser(user) || !session?.access_token) return;
    void fetchPendingCounts();
    const tick = () => {
      if (document.visibilityState === 'visible') void fetchPendingCounts();
    };
    const interval = setInterval(tick, 60000);
    return () => clearInterval(interval);
  }, [user, session?.access_token, fetchPendingCounts]);

  useEffect(() => {
    if (!user || !isAdminUser(user)) return;
    const supabase = createClient();
    let debounceTimer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => fetchPendingCounts(), 500);
    };
    const channel = supabase.channel('admin-layout-badges');
    const tables = [
      'bookings',
      'properties',
      'pending_host_applications',
      'pending_profile_pictures',
      'dispensaries',
    ];
    for (const table of tables) {
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table },
        schedule
      );
    }
    channel.subscribe();
    return () => {
      clearTimeout(debounceTimer);
      supabase.removeChannel(channel);
    };
  }, [user, fetchPendingCounts]);

  const navItems: NavItem[] = [
    { label: 'Dashboard', href: '/admin', icon: <LayoutDashboard className="w-5 h-5" /> },
    { label: 'Host Registrations', href: '/admin/hosts', icon: <UserPlus className="w-5 h-5" /> },
    { label: 'Wellness Partner Applications', href: '/admin/dispensaries', icon: <Leaf className="w-5 h-5" /> },
    { label: 'Manage Users', href: '/admin/users', icon: <Users className="w-5 h-5" /> },
    { label: 'Property Management', href: '/admin/listings', icon: <Building className="w-5 h-5" /> },
    { label: 'iCal Sync Tracker', href: '/admin/ical-sync', icon: <CalendarClock className="w-5 h-5" /> },
    { label: 'Featured Vibes', href: '/admin/featured-retreats', icon: <Sparkles className="w-5 h-5" /> },
    { label: 'Profile Pictures', href: '/admin/profile-pictures', icon: <Image className="w-5 h-5" /> },
    { label: 'Manage Reservations', href: '/admin/reservations', icon: <Calendar className="w-5 h-5" /> },
    { label: 'Reviews Management', href: '/admin/reviews', icon: <Star className="w-5 h-5" /> },
    {
      label: 'Admin Reviews',
      icon: <Star className="w-5 h-5" />,
      children: [
        { label: 'Add VibesBNB Review', href: '/admin/reviews/add', icon: <Star className="w-4 h-4" /> },
        { label: 'Invite guest review', href: '/admin/reviews/invite', icon: <Star className="w-4 h-4" /> },
        { label: 'All Reviews', href: '/admin/reviews/all', icon: <Star className="w-4 h-4" /> },
        { label: 'Pending Reviews', href: '/admin/reviews/pending', icon: <Star className="w-4 h-4" /> },
      ],
    },
    { label: 'Manage Service Fee', href: '/admin/service-fee', icon: <Settings className="w-5 h-5" /> },
    { label: 'Document Verification', href: '/admin/verification', icon: <FileText className="w-5 h-5" /> },
    { label: 'Adapted Accessibility', href: '/admin/accessibility', icon: <Accessibility className="w-5 h-5" /> },
    { label: 'Messages', href: '/admin/messages', icon: <MessageSquare className="w-5 h-5" /> },
    {
      label: 'Admin notification emails',
      href: '/admin/notification-emails',
      icon: <Mail className="w-5 h-5" />,
    },
    { label: 'Sales reports', href: '/admin/reports', icon: <FileText className="w-5 h-5" /> },
    { label: 'Manage Payout', href: '/admin/payouts', icon: <Settings className="w-5 h-5" /> },
    ...(isReferralAffiliateEnabledClient()
      ? [
          { label: 'Referral Links', href: '/admin/referrals', icon: <Share2 className="w-5 h-5" /> },
          { label: 'Affiliates', href: '/admin/affiliates', icon: <UserPlus className="w-5 h-5" /> },
        ]
      : []),
    { label: 'Search Settings', href: '/admin/search-settings', icon: <Search className="w-5 h-5" /> },
    { label: 'Upload Hero Image', href: '/admin/upload-hero-image', icon: <Upload className="w-5 h-5" /> },
    { label: 'Change Password', href: '/admin/change-password', icon: <Lock className="w-5 h-5" /> },
  ];

  // Get badge count for a nav item
  const getBadgeCount = (label: string): number => {
    if (label === 'Property Management') return pendingPropertyCount;
    if (label === 'Host Registrations') return pendingHostCount;
    if (label === 'Profile Pictures') return pendingPictureCount;
    if (label === 'Wellness Partner Applications') return pendingDispensaryCount;
    return 0;
  };

  const toggleExpanded = (label: string) => {
    setExpandedItems((prev) =>
      prev.includes(label) ? prev.filter((item) => item !== label) : [...prev, label]
    );
  };

  const isActive = (href?: string) => {
    if (!href) return false;
    // Exact match for list hubs that also have nested sibling routes
    if (href === '/admin' || href === '/admin/reviews') {
      return pathname === href;
    }
    return pathname === href || pathname.startsWith(href + '/');
  };

  const handleLogout = async () => {
    await signOut();
    router.push('/');
  };

  const quickNavItems = navItems.flatMap((item) =>
    item.children
      ? item.children.map((child) => ({
          label: child.label,
          href: child.href || '#',
          icon: child.icon,
          badge: 0,
        }))
      : [
          {
            label: item.label,
            href: item.href || '#',
            icon: item.icon,
            badge: getBadgeCount(item.label),
          },
        ]
  );

  return (
    <div className="admin-shell min-h-dvh bg-gray-50 flex">
      {/* Backdrop for slide-out admin drawer on iPhone Duo / mobile / tablet (< lg) */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[1px] lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar (fixed on lg+, slide-out drawer on < lg) */}
      <aside
        aria-label="Admin navigation"
        className={`w-72 max-w-[85vw] lg:w-64 bg-[#193F25] text-white flex flex-col fixed inset-y-0 left-0 z-50 h-dvh pl-[env(safe-area-inset-left,0px)] transform transition-transform duration-300 ease-out lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full pointer-events-none lg:pointer-events-auto'
        }`}
      >
        {/* Logo */}
        <div className="p-4 sm:p-6 short:p-3 squat:p-4 border-b border-forest-700 flex items-center justify-between gap-2 shrink-0">
          <Link href="/admin" className="flex items-center space-x-2 min-w-0">
            <div className="w-8 h-8 short:w-7 short:h-7 flex items-center justify-center shrink-0">
              <img src="/logo.png" alt="VibesBNB Logo" className="w-full h-full object-contain" />
            </div>
            <div className="min-w-0">
              <div className="text-lg short:text-base font-bold leading-tight">Vibesbnb</div>
              <div className="text-xs text-forest-200">Catch a vibe</div>
            </div>
          </Link>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1.5 rounded-lg text-forest-200 hover:text-white hover:bg-forest-700 transition"
            aria-label="Close admin menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Welcome Section */}
        <div className="px-4 py-3 short:py-2 border-b border-forest-700 shrink-0">
          <div className="text-sm short:text-xs text-forest-200">Welcome, Admin</div>
        </div>

        {/* Navigation */}
        <nav
          ref={sidebarNavRef}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain admin-duo-scroll py-3 short:py-2 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]"
        >
          {navItems.map((item) => (
            <div key={item.label}>
              {item.children ? (
                <>
                  <button
                    type="button"
                    onClick={() => toggleExpanded(item.label)}
                    className={`w-full flex items-center justify-between px-4 py-3 short:py-2 text-left hover:bg-forest-700 transition ${
                      expandedItems.includes(item.label) ? 'bg-forest-700' : ''
                    }`}
                  >
                    <div className="flex items-center space-x-3 min-w-0">
                      {item.icon}
                      <span className="text-sm truncate">{item.label}</span>
                    </div>
                    {expandedItems.includes(item.label) ? (
                      <ChevronDown className="w-4 h-4 shrink-0" />
                    ) : (
                      <ChevronRight className="w-4 h-4 shrink-0" />
                    )}
                  </button>
                  {expandedItems.includes(item.label) && (
                    <div className="bg-forest-800">
                      {item.children.map((child) => (
                        <Link
                          key={child.label}
                          href={child.href || '#'}
                          className={`flex items-center space-x-3 px-4 py-2 pl-12 text-sm hover:bg-forest-700 transition ${
                            isActive(child.href) ? 'bg-forest-700' : ''
                          }`}
                        >
                          {child.icon}
                          <span className="truncate">{child.label}</span>
                        </Link>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <Link
                  href={item.href || '#'}
                  className={`flex items-center justify-between gap-2 px-4 py-3 short:py-2 hover:bg-forest-700 transition ${
                    isActive(item.href) ? 'bg-forest-700 border-r-2 border-white' : ''
                  }`}
                >
                  <div className="flex items-center space-x-3 min-w-0">
                    <span className="shrink-0">{item.icon}</span>
                    <span className="text-sm truncate">{item.label}</span>
                  </div>
                  {getBadgeCount(item.label) > 0 && (
                    <span className="bg-amber-500 text-black text-xs font-bold px-2 py-0.5 rounded-full min-w-[20px] text-center shrink-0">
                      {getBadgeCount(item.label)}
                    </span>
                  )}
                </Link>
              )}
            </div>
          ))}
        </nav>

        {/* Thumb-friendly vertical scroll slider for Duo / short screens */}
        <AdminVerticalSliderBar
          scrollPos={navScrollPos}
          maxScroll={navMaxScroll}
          onSlide={setNavScrollPos}
          onStep={stepNavScroll}
          ariaLabel="Scroll admin menu"
          variant="sidebar"
          className="lg:hidden shrink-0 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))]"
        />
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col lg:ml-64">
        {/* Header */}
        <header className="bg-white border-b border-gray-200 sticky top-0 z-20">
          <div className="px-3 sm:px-6 py-2.5 sm:py-4 short:py-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 sm:gap-4 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#193F25] text-white text-xs sm:text-sm font-medium hover:bg-forest-700 transition shrink-0"
                aria-label="Open admin menu"
                aria-expanded={mobileMenuOpen}
              >
                <Menu className="w-4 h-4" />
                <span>Menu</span>
              </button>
              <Link
                href="/"
                className="text-gray-600 hover:text-gray-900 flex items-center gap-1.5 sm:gap-2 min-w-0"
              >
                <Globe className="w-4 h-4 shrink-0" />
                <span className="text-xs sm:text-sm truncate">
                  <span className="sm:hidden">Main Site</span>
                  <span className="hidden sm:inline">Go To Main Site</span>
                </span>
              </Link>
            </div>
            <div className="flex items-center gap-2 sm:gap-4 shrink-0">
              <select
                aria-label="Admin language"
                className="text-xs sm:text-sm border border-gray-300 rounded px-2 sm:px-3 py-1 text-gray-700"
              >
                <option>English</option>
              </select>
              <button
                type="button"
                onClick={handleLogout}
                className="flex items-center gap-1.5 text-gray-600 hover:text-gray-900 text-xs sm:text-sm"
              >
                <LogOut className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">Logout</span>
              </button>
            </div>
          </div>

          {/* Horizontal Quick-Menu Slider for iPhone Duo & small screens (< lg) */}
          <div className="lg:hidden border-t border-gray-100 bg-gray-50/90 px-2 sm:px-4 py-2 short:py-1.5">
            <AdminHorizontalSlider
              ariaLabel="Slide admin menus"
              depKey={`${pathname}:${quickNavItems.length}`}
              stepPx={200}
            >
              <div className="flex items-center gap-1.5 w-max">
                {quickNavItems.map((item) => {
                  const active = isActive(item.href);
                  return (
                    <Link
                      key={item.href}
                      ref={active ? activeQuickItemRef : undefined}
                      href={item.href}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 short:py-1 rounded-full text-xs font-medium whitespace-nowrap transition shrink-0 border ${
                        active
                          ? 'bg-[#193F25] text-white border-[#193F25] shadow-sm'
                          : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-100'
                      }`}
                    >
                      <span className="[&>svg]:w-3.5 [&>svg]:h-3.5 shrink-0">{item.icon}</span>
                      <span>{item.label}</span>
                      {item.badge > 0 && (
                        <span className="bg-amber-500 text-black text-[10px] font-bold px-1.5 py-0.2 rounded-full leading-tight">
                          {item.badge}
                        </span>
                      )}
                    </Link>
                  );
                })}
              </div>
            </AdminHorizontalSlider>
          </div>
        </header>

        {/* Page Content */}
        <main className="flex-1 min-w-0 !min-h-0 p-3 sm:p-6 short:p-3">{children}</main>

        {/* Footer */}
        <footer className="bg-white border-t border-gray-200 py-3 sm:py-4 px-4 sm:px-6 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]">
          <p className="text-xs sm:text-sm text-gray-500 text-center">
            Copyright © Vibesbnb. All rights reserved.
          </p>
        </footer>
      </div>
    </div>
  );
}

