'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useRouter, usePathname } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { getHeadersForAdminFetch } from '@/lib/supabase/adminSession';
import { createClient } from '@/lib/supabase/client';
import { isAdminUser } from '@/lib/auth/isAdmin';
import { isReferralAffiliateEnabledClient } from '@/lib/referrals/config';
import { loginUrlWithNext } from '@/lib/auth/safeReturnPath';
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
  const [pendingPropertyCount, setPendingPropertyCount] = useState(0);
  const [pendingHostCount, setPendingHostCount] = useState(0);
  const [pendingPictureCount, setPendingPictureCount] = useState(0);
  const [pendingDispensaryCount, setPendingDispensaryCount] = useState(0);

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
      ? [{ label: 'Affiliates', href: '/admin/affiliates', icon: <UserPlus className="w-5 h-5" /> }]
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

  return (
    <div className="admin-shell min-h-screen bg-gray-50 flex">
      {/* Sidebar */}
      <aside className="w-64 bg-[#193F25] text-white flex flex-col fixed h-screen">
        {/* Logo */}
        <div className="p-6 border-b border-forest-700">
          <Link href="/admin" className="flex items-center space-x-2">
            <div className="w-8 h-8 flex items-center justify-center">
              <img src="/logo.png" alt="VibesBNB Logo" className="w-full h-full object-contain" />
            </div>
            <div>
              <div className="text-lg font-bold">Vibesbnb</div>
              <div className="text-xs text-forest-200">Catch a vibe</div>
            </div>
          </Link>
        </div>

        {/* Welcome Section */}
        <div className="p-4 border-b border-forest-700">
          <div className="text-sm text-forest-200">Welcome, Admin</div>
        </div>

        {/* Navigation */}
        <nav className="flex-1 overflow-y-auto py-4">
          {navItems.map((item) => (
            <div key={item.label}>
              {item.children ? (
                <>
                  <button
                    onClick={() => toggleExpanded(item.label)}
                    className={`w-full flex items-center justify-between px-4 py-3 text-left hover:bg-forest-700 transition ${
                      expandedItems.includes(item.label) ? 'bg-forest-700' : ''
                    }`}
                  >
                    <div className="flex items-center space-x-3">
                      {item.icon}
                      <span className="text-sm">{item.label}</span>
                    </div>
                    {expandedItems.includes(item.label) ? (
                      <ChevronDown className="w-4 h-4" />
                    ) : (
                      <ChevronRight className="w-4 h-4" />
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
                          <span>{child.label}</span>
                        </Link>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <Link
                  href={item.href || '#'}
                  className={`flex items-center justify-between px-4 py-3 hover:bg-forest-700 transition ${
                    isActive(item.href) ? 'bg-forest-700 border-r-2 border-white' : ''
                  }`}
                >
                  <div className="flex items-center space-x-3">
                    {item.icon}
                    <span className="text-sm">{item.label}</span>
                  </div>
                  {getBadgeCount(item.label) > 0 && (
                    <span className="bg-amber-500 text-black text-xs font-bold px-2 py-0.5 rounded-full min-w-[20px] text-center">
                      {getBadgeCount(item.label)}
                    </span>
                  )}
                </Link>
              )}
            </div>
          ))}
        </nav>
      </aside>

      {/* Main Content */}
      <div className="flex-1 ml-64">
        {/* Header */}
        <header className="bg-white border-b border-gray-200 sticky top-0 z-10">
          <div className="px-6 py-4 flex items-center justify-between">
            <div className="flex items-center space-x-4">
              <Link href="/" className="text-gray-600 hover:text-gray-900 flex items-center space-x-2">
                <Globe className="w-4 h-4" />
                <span className="text-sm">Go To Main Site</span>
              </Link>
            </div>
            <div className="flex items-center space-x-4">
              <select className="text-sm border border-gray-300 rounded px-3 py-1 text-gray-700">
                <option>English</option>
              </select>
              <button
                onClick={handleLogout}
                className="flex items-center space-x-2 text-gray-600 hover:text-gray-900 text-sm"
              >
                <LogOut className="w-4 h-4" />
                <span>Logout</span>
              </button>
            </div>
          </div>
        </header>

        {/* Page Content */}
        <main className="p-6">{children}</main>

        {/* Footer */}
        <footer className="bg-white border-t border-gray-200 py-4 px-6">
          <p className="text-sm text-gray-500 text-center">
            Copyright © Vibesbnb. All rights reserved.
          </p>
        </footer>
      </div>
    </div>
  );
}

