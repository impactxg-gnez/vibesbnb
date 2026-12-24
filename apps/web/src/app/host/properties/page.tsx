'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { Plus, Home, Edit, Trash2, ExternalLink, Upload, Power, Map, CalendarClock, CalendarCheck, CalendarX, History, X, Loader2, Wand2, Share2, MessageSquare, AlertTriangle, CreditCard, ArrowRight, Bed, Clock, Link2, Copy } from 'lucide-react';
import { validateProperty, getMissingFieldsSummary, canPublish, PropertyValidation } from '@/lib/property-validation';
import { propertyMissingCheckInOutTimes } from '@/lib/checkInOutPolicy';

interface BookingSummaryItem {
  id: string;
  status: string;
  total_price?: number;
  check_in?: string;
  check_out?: string;
  guest_name?: string;
  property_name?: string;
  created_at?: string;
}
import toast from 'react-hot-toast';
import { createClient } from '@/lib/supabase/client';
import {
  getHostScopeUserId,
  getHostScopeUserIdFromAuthOnly,
  onImpersonationChanged,
} from '@/lib/adminHostImpersonation';
import { HostImpersonationBanner } from '@/components/host/HostImpersonationBanner';
import { writeHostPropertiesCache } from '@/lib/hostPropertiesLocalCache';
import { listingCardImagesFromRow } from '@/lib/propertyImageUrls';
import { HostPayoutBreakdown } from '@/components/host/HostPayoutBreakdown';
import { useHostPayoutPreview } from '@/hooks/useHostPayoutPreview';
import { isCheckInDatePast } from '@/lib/dateUtils';
import { suggestPropertySlug } from '@/lib/propertySlug';
import { useUnreadMessageCount } from '@/lib/chat/unreadMessageCount';
import { UnreadMessageBadge } from '@/components/chat/UnreadMessageBadge';

type HostBookingPanelType = 'new' | 'upcoming' | 'previous' | 'missed';

/** List view only — never select images[] / rooms / embedding (base64 galleries hang the request). */
const HOST_PROPERTY_LIST_COLUMNS = [
  'id',
  'name',
  'title',
  'description',
  'location',
  'bedrooms',
  'bathrooms',
  'beds',
  'guests',
  'price',
  'status',
  'wellness_friendly',
  'check_in_time',
  'check_out_time',
  'google_maps_url',
  'source_url',
  'latitude',
  'longitude',
  'type',
  'amenities',
  'cover_image',
  'created_at',
  'custom_slug',
].join(',');

const HOST_PROPERTY_LIST_COLUMNS_NO_SLUG = HOST_PROPERTY_LIST_COLUMNS.replace(
  ',custom_slug',
  ''
);

function withTimeout<T>(promise: PromiseLike<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error(`${label} timed out after ${ms}ms`));
    }, ms);
    Promise.resolve(promise).then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

interface Property {
  id: string;
  name: string;
  description?: string;
  location: string;
  bedrooms: number;
  bathrooms?: number;
  beds?: number;
  guests?: number;
  price: number;
  images: string[];
  amenities?: string[];
  status: 'active' | 'draft' | 'inactive' | 'pending_approval';
  wellnessFriendly: boolean;
  check_in_time?: string | null;
  check_out_time?: string | null;
  googleMapsUrl?: string;
  sourceUrl?: string;
  customSlug?: string | null;
  coordinates?: {
    lat: number;
    lng: number;
  };
  type?: string;
}

export default function HostPropertiesPage() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const unreadMessages = useUnreadMessageCount();
  const [properties, setProperties] = useState<Property[]>([]);
  const [showImportModal, setShowImportModal] = useState(false);
  const [importUrl, setImportUrl] = useState('');
  const [importing, setImporting] = useState(false);
  const [loadingProperties, setLoadingProperties] = useState(true);
  const [selectedProperties, setSelectedProperties] = useState<string[]>([]);
  const [showGoogleLocationModal, setShowGoogleLocationModal] = useState(false);
  const [propertiesForLocation, setPropertiesForLocation] = useState<Array<{ id: string; name: string; url: string }>>([]);
  const [updatingLocations, setUpdatingLocations] = useState(false);
  const [slugModalProperty, setSlugModalProperty] = useState<Property | null>(null);
  const [slugDraft, setSlugDraft] = useState('');
  const [savingSlug, setSavingSlug] = useState(false);
  const [stats, setStats] = useState({
    totalProperties: 0,
    activeListings: 0,
    thisMonthRevenue: 0,
    totalBookings: 0,
    newBookings: 0,
  });
  const [bookingSummary, setBookingSummary] = useState({
    new: 0,
    upcoming: 0,
    previous: 0,
    missed: 0,
  });
  const [bookingBuckets, setBookingBuckets] = useState<{
    new: BookingSummaryItem[];
    upcoming: BookingSummaryItem[];
    previous: BookingSummaryItem[];
    missed: BookingSummaryItem[];
  }>({
    new: [],
    upcoming: [],
    previous: [],
    missed: [],
  });
  const [bookingDetails, setBookingDetails] = useState<{
    type: HostBookingPanelType;
    title: string;
    description: string;
    bookings: BookingSummaryItem[];
  } | null>(null);
  const [bookingActionLoading, setBookingActionLoading] = useState<string | null>(null);
  const [hasPayoutSettings, setHasPayoutSettings] = useState<boolean | null>(null);
  const [hostScopeRevision, setHostScopeRevision] = useState(0);

  useEffect(() => onImpersonationChanged(() => setHostScopeRevision((n) => n + 1)), []);

  useEffect(() => {
    if (!loading && !user) {
      router.push('/login');
    }
  }, [user, loading, router]);

  // Check if payout settings are configured
  useEffect(() => {
    if (user?.id) {
      const payoutInfo = user.user_metadata?.payout_info;
      setHasPayoutSettings(!!payoutInfo?.account_number_masked);
    }
  }, [user?.id, user?.user_metadata?.payout_info]);

  useEffect(() => {
    if (user?.id) {
      // Only clear mock data, not real properties
      // We'll be more conservative - only remove if ALL properties are clearly mock data
      const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const isSupabaseConfigured = supabaseUrl &&
        supabaseUrl !== '' &&
        supabaseUrl !== 'https://placeholder.supabase.co';

      if (isSupabaseConfigured) {
        const scopeId = getHostScopeUserIdFromAuthOnly(user) || user.id;
        const propertiesKey = `properties_${scopeId}`;
        const cachedProperties = localStorage.getItem(propertiesKey);
        if (cachedProperties) {
          try {
            const parsed = JSON.parse(cachedProperties);
            // Only remove if ALL properties are mock data (not just some)
            // This prevents accidentally removing real properties
            const allMockData = parsed.length > 0 && parsed.every((p: any) =>
              p.name === 'Mountain View Cabin' ||
              p.name === 'Beach Villa' ||
              p.name === 'Cedar Grove Cabin' ||
              p.name === 'Lakeside Lodge' ||
              p.id === '1' ||
              p.id === '2' ||
              p.id === '3' ||
              (typeof p.id === 'string' && p.id.length < 5) // Very short IDs are likely mock data
            );
            if (allMockData) {
              console.log('[Properties] Removing mock data from localStorage');
              localStorage.removeItem(propertiesKey);
            } else {
              console.log('[Properties] Keeping localStorage properties (contains real data)');
            }
          } catch (e) {
            // If parsing fails, don't remove - might be corrupted but could contain real data
            console.error('[Properties] Error parsing localStorage, keeping it:', e);
          }
        }
      }

      loadProperties();
    }
    // loadProperties is intentionally omitted: re-run only on user id / impersonation scope.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see above
  }, [user?.id, hostScopeRevision]);

  const loadProperties = useCallback(async () => {
    if (!user) return;

    setLoadingProperties(true);
    try {
      const supabase = createClient();
      const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
      const isSupabaseConfigured = supabaseUrl &&
        supabaseUrl !== '' &&
        supabaseUrl !== 'https://placeholder.supabase.co' &&
        supabaseKey &&
        supabaseKey !== '' &&
        supabaseKey !== 'placeholder-key';

      // If Supabase is not configured, use localStorage immediately
      if (!isSupabaseConfigured) {
        console.log('[Properties] Supabase not configured, loading from localStorage');
        console.log('[Properties] User ID:', user?.id);
        loadFromLocalStorage();
        return;
      }

      // Wait for session to be available (important after sign-in)
      let supabaseUser = null;
      let retries = 0;
      const maxRetries = 5;

      while (retries < maxRetries && !supabaseUser) {
        const { data: { user: userData }, error: authError } = await supabase.auth.getUser();

        if (userData) {
          supabaseUser = userData;
          console.log('[Properties] Session loaded successfully, user ID:', supabaseUser.id);
          break;
        }

        if (authError) {
          console.log('[Properties] Auth error (attempt', retries + 1, '):', authError.message);
        }

        // If no user found, wait a bit and retry (session might still be loading)
        if (retries < maxRetries - 1) {
          await new Promise(resolve => setTimeout(resolve, 500));
        }
        retries++;
      }

      // Stale Supabase session: e.g. signed into demo@host while a real JWT was still on the client.
      // Querying with that UUID yields no rows; cached listings live under demo-* in localStorage.
      if (
        supabaseUser &&
        user?.id?.startsWith('demo-') &&
        supabaseUser.id !== user.id
      ) {
        console.warn(
          '[Properties] Supabase session does not match demo host user; dropping session for listing scope'
        );
        try {
          await supabase.auth.signOut({ scope: 'local' });
        } catch {
          /* ignore */
        }
        supabaseUser = null;
      }

      // If there's an auth error or no user after retries, fall back to localStorage
      if (!supabaseUser) {
        console.log('[Properties] No Supabase user found after', maxRetries, 'attempts, falling back to localStorage');
        loadFromLocalStorage();
        return;
      }

      if (supabaseUser) {
        const hostScopeId = getHostScopeUserId(user, supabaseUser.id);
        // Fetch properties from Supabase (slim columns — select('*') hangs on base64 galleries)
        console.log('[Properties] Loading properties for host_id:', hostScopeId);
        const { data: sessionData } = await supabase.auth.getSession();
        const listHeaders: Record<string, string> = {
          Authorization: `Bearer ${sessionData.session?.access_token || ''}`,
        };
        if (hostScopeId !== supabaseUser.id) {
          listHeaders['x-impersonate-host-id'] = hostScopeId;
        }

        let propertiesData: any[] | null = null;
        let error: { message?: string } | null = null;

        try {
          const listRes = await withTimeout(
            fetch('/api/host/properties', {
              headers: listHeaders,
              cache: 'no-store',
              credentials: 'same-origin',
            }),
            20000,
            'Host properties API'
          );
          if (listRes.ok) {
            const payload = await listRes.json().catch(() => ({}));
            if (Array.isArray(payload.properties)) {
              propertiesData = payload.properties;
              error = null;
            }
          } else {
            const payload = await listRes.json().catch(() => ({}));
            error = { message: payload.error || `Host properties API ${listRes.status}` };
          }
        } catch (apiError: unknown) {
          error = {
            message: apiError instanceof Error ? apiError.message : 'Host properties API failed',
          };
        }

        if (!propertiesData) {
        let listQuery = supabase
          .from('properties')
          .select(HOST_PROPERTY_LIST_COLUMNS)
          .eq('host_id', hostScopeId)
          .order('created_at', { ascending: false });
        const fallback = await withTimeout(
          listQuery,
          20000,
          'Host properties query'
        );
        propertiesData = fallback.data;
        error = fallback.error;
        }

        if (error && /custom_slug/i.test(error.message || '')) {
          const fallback = await withTimeout(
            supabase
              .from('properties')
              .select(HOST_PROPERTY_LIST_COLUMNS_NO_SLUG)
              .eq('host_id', hostScopeId)
              .order('created_at', { ascending: false }),
            20000,
            'Host properties query'
          );
          propertiesData = fallback.data;
          error = fallback.error;
        }

        if (error) {
          console.error('[Properties] Error loading properties from Supabase:', error);
          console.log('[Properties] Falling back to localStorage due to Supabase error');
          // If Supabase query fails, fall back to localStorage
          loadFromLocalStorage();
          return;
        } else {
          console.log('[Properties] Found properties from Supabase:', propertiesData?.length || 0);

          let finalProperties: Property[] = [];

          if (propertiesData && propertiesData.length > 0) {
            // Transform Supabase data to Property interface
            finalProperties = propertiesData.map((p: any) => {
              // Clean up property name - remove "Property Listing" prefix
              let propertyName = p.name || p.title || 'Untitled Property';
              propertyName = propertyName
                .replace(/^Property\s+Listing[_\s-]*/i, '')
                .replace(/^property-listing[_\s-]*/i, '')
                .trim() || 'Untitled Property';

              const images = listingCardImagesFromRow(p);

              return {
                id: p.id,
                name: propertyName,
                description: p.description || '',
                location: p.location || '',
                bedrooms: p.bedrooms || 0,
                bathrooms: p.bathrooms,
                beds: p.beds,
                guests: p.guests || 0,
                price: p.price ? Number(p.price) : 0,
                images,
                amenities: p.amenities || [],
                status: (p.status || 'active') as 'active' | 'draft' | 'inactive' | 'pending_approval',
                wellnessFriendly: p.wellness_friendly || false,
                check_in_time: p.check_in_time ?? null,
                check_out_time: p.check_out_time ?? null,
                googleMapsUrl: p.google_maps_url,
                sourceUrl: p.source_url,
                customSlug: typeof p.custom_slug === 'string' && p.custom_slug ? p.custom_slug : null,
                coordinates: p.latitude && p.longitude ? {
                  lat: p.latitude,
                  lng: p.longitude,
                } : undefined,
                type: p.type || '',
              };
            });
          }

          // Always check localStorage as backup/fallback
          const savedProperties = localStorage.getItem(`properties_${hostScopeId}`);
          if (savedProperties) {
            try {
              const localStorageProperties = JSON.parse(savedProperties);
              console.log('[Properties] Found', localStorageProperties.length, 'properties in localStorage');

              // Merge Supabase and localStorage properties (avoid duplicates)
              const supabaseIds = new Set(finalProperties.map(p => p.id));
              localStorageProperties.forEach((localProp: any) => {
                if (!supabaseIds.has(localProp.id)) {
                  // Property exists in localStorage but not in Supabase - add it
                  // Clean up property name - remove "Property Listing" prefix
                  let propertyName = localProp.name || 'Untitled Property';
                  propertyName = propertyName
                    .replace(/^Property\s+Listing[_\s-]*/i, '')
                    .replace(/^property-listing[_\s-]*/i, '')
                    .trim() || 'Untitled Property';

                  // Ensure at least one image
                  let images = localProp.images || [];
                  if (images.length === 0) {
                    images = ['https://via.placeholder.com/800x600/1a1a1a/ffffff?text=No+Image'];
                  }

                  finalProperties.push({
                    id: localProp.id,
                    name: propertyName,
                    description: localProp.description || '',
                    location: localProp.location || '',
                    bedrooms: localProp.bedrooms || 0,
                    bathrooms: localProp.bathrooms,
                    beds: localProp.beds,
                    guests: localProp.guests || 0,
                    price: localProp.price ? Number(localProp.price) : 0,
                    images: images,
                    amenities: localProp.amenities || [],
                    status: (localProp.status || 'draft') as 'active' | 'draft' | 'inactive' | 'pending_approval',
                    wellnessFriendly: localProp.wellnessFriendly || false,
                    check_in_time: localProp.check_in_time ?? localProp.checkInTime ?? null,
                    check_out_time: localProp.check_out_time ?? localProp.checkOutTime ?? null,
                    googleMapsUrl: localProp.googleMapsUrl,
                    sourceUrl: localProp.sourceUrl,
                    customSlug: localProp.customSlug || localProp.custom_slug || null,
                    coordinates: localProp.coordinates,
                    type: localProp.type || '',
                  });
                  console.log('[Properties] Added property from localStorage backup:', localProp.id);
                }
              });
            } catch (e) {
              console.error('[Properties] Error parsing localStorage properties:', e);
            }
          }

          // Always sync merged properties back to localStorage for persistence
          if (finalProperties.length > 0) {
            // Auto-unpublish properties that are active but don't meet validation requirements
            const propertiesToUnpublish = finalProperties.filter(p => {
              if (p.status !== 'active') return false;
              const validation = validateProperty(p);
              return !validation.isComplete;
            });

            if (propertiesToUnpublish.length > 0 && supabaseUser) {
              console.log('[Properties] Auto-unpublishing', propertiesToUnpublish.length, 'incomplete properties');
              
              // Update status in Supabase
              for (const prop of propertiesToUnpublish) {
                const { error } = await supabase
                  .from('properties')
                  .update({ status: 'draft', updated_at: new Date().toISOString() })
                  .eq('id', prop.id)
                  .eq('host_id', hostScopeId);
                
                if (error) {
                  console.error('[Properties] Failed to auto-unpublish:', prop.id, error);
                } else {
                  // Update local state
                  prop.status = 'draft';
                  console.log('[Properties] Auto-unpublished:', prop.name);
                }
              }

              // Show toast notification about auto-unpublished properties
              if (propertiesToUnpublish.length > 0) {
                toast.error(
                  `${propertiesToUnpublish.length} ${propertiesToUnpublish.length === 1 ? 'property has' : 'properties have'} been unpublished due to missing required information. Please complete the listings to publish them.`,
                  { duration: 6000 }
                );
              }
            }

            setProperties(finalProperties);
            // Sync slim metadata only — never base64 images (quota)
            writeHostPropertiesCache(
              hostScopeId,
              finalProperties as unknown as Record<string, unknown>[]
            );
            console.log('[Properties] Synced', finalProperties.length, 'properties to localStorage');
            // Load stats after properties are loaded
            setTimeout(() => loadStats(), 100);
          } else {
            // No properties found in Supabase - check localStorage one more time
            console.log('[Properties] No properties found in Supabase for host_id:', hostScopeId);
            const savedProperties = localStorage.getItem(`properties_${hostScopeId}`);
            if (savedProperties) {
              try {
                const localStorageProperties = JSON.parse(savedProperties);
                if (localStorageProperties.length > 0) {
                  console.log('[Properties] Found', localStorageProperties.length, 'properties in localStorage fallback');
                  // Transform localStorage properties to Property interface
                  const transformedProperties = localStorageProperties.map((p: any) => ({
                    id: p.id,
                    name: p.name || p.title || 'Untitled Property',
                    description: p.description || '',
                    location: p.location || '',
                    bedrooms: p.bedrooms || 0,
                    bathrooms: p.bathrooms,
                    beds: p.beds,
                    guests: p.guests || 0,
                    price: p.price ? Number(p.price) : 0,
                    images: p.images || [],
                    amenities: p.amenities || [],
                    status: (p.status || 'draft') as 'active' | 'draft' | 'inactive' | 'pending_approval',
                    wellnessFriendly: p.wellnessFriendly || p.wellness_friendly || false,
                    googleMapsUrl: p.googleMapsUrl || p.google_maps_url,
                    customSlug: p.customSlug || p.custom_slug || null,
                    coordinates: p.coordinates || (p.latitude && p.longitude ? { lat: p.latitude, lng: p.longitude } : undefined),
                    type: p.type || '',
                  }));
                  setProperties(transformedProperties);
                  setTimeout(() => loadStats(), 100);
                  return;
                }
              } catch (e) {
                console.error('[Properties] Error parsing localStorage in fallback:', e);
              }
            }

            // No properties found anywhere - show empty state
            setProperties([]);
            setStats({
              totalProperties: 0,
              activeListings: 0,
              thisMonthRevenue: 0,
              totalBookings: 0,
              newBookings: 0,
            });
          }
        }
      }
    } catch (error) {
      console.error('Error loading properties:', error);
      // Always try localStorage as fallback, even if Supabase is configured
      console.log('[Properties] Error occurred, falling back to localStorage');
      try {
        loadFromLocalStorage();
      } catch (fallbackError) {
        console.error('[Properties] localStorage fallback failed:', fallbackError);
        setProperties([]);
      }
    } finally {
      setLoadingProperties(false);
    }
  }, [user?.id]);


  const loadFromLocalStorage = () => {
    const scopeId = user ? getHostScopeUserIdFromAuthOnly(user) || user.id : '';
    const savedProperties = localStorage.getItem(`properties_${scopeId}`);
    if (savedProperties) {
      try {
        const parsedProperties = JSON.parse(savedProperties);
        setProperties(parsedProperties);
        // Load stats after properties are loaded
        setTimeout(() => loadStats(), 100);
      } catch (error) {
        console.error('Failed to load properties from localStorage:', error);
        setProperties([]);
        setStats({
          totalProperties: 0,
          activeListings: 0,
          thisMonthRevenue: 0,
          totalBookings: 0,
          newBookings: 0,
        });
        setBookingSummary({ new: 0, upcoming: 0, previous: 0, missed: 0 });
      }
    } else {
      setProperties([]);
      setStats({
        totalProperties: 0,
        activeListings: 0,
        thisMonthRevenue: 0,
        totalBookings: 0,
        newBookings: 0,
      });
      setBookingSummary({ new: 0, upcoming: 0, previous: 0, missed: 0 });
    }
  };

  const loadStats = useCallback(async () => {
    if (!user) return;

    try {
      const supabase = createClient();

      // Wait for user to be available
      const { data: { user: supabaseUser }, error: authError } = await supabase.auth.getUser();

      if (authError) {
        console.log('[Stats] Auth error while getting user:', authError.message);
      }

      if (!supabaseUser) {
        console.log('[Stats] No Supabase user available, skipping stats load');
        return;
      }

      if (supabaseUser) {
        const hostScopeId = getHostScopeUserId(user!, supabaseUser.id);
        // Get all properties for this host
        const { data: propertiesData } = await supabase
          .from('properties')
          .select('id, status')
          .eq('host_id', hostScopeId);

        const totalProperties = propertiesData?.length || 0;
        const activeListings = propertiesData?.filter(p => p.status === 'active').length || 0;

        // Authoritative scope: bookings for this host only (never rely on property_id IN alone —
        // that can overlap or be mis-merged; host_id is the source of truth).
        const { data: bookingsData, error: bookingsError } = await supabase
          .from('bookings')
          .select('id,status,total_price,created_at,check_in,check_out,guest_name,property_name,property_id,host_id')
          .eq('host_id', hostScopeId);

        if (bookingsError) {
          console.error('[Stats] Bookings query failed:', bookingsError);
          setBookingSummary({ new: 0, upcoming: 0, previous: 0, missed: 0 });
          setBookingBuckets({ new: [], upcoming: [], previous: [], missed: [] });
          setBookingDetails(null);
          setStats({
            totalProperties,
            activeListings,
            thisMonthRevenue: 0,
            totalBookings: 0,
            newBookings: 0,
          });
          return;
        }

        const rows = (bookingsData || []).filter((b) => b.host_id === hostScopeId);

        const now = new Date();
        const firstDayOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const confirmedBookings = rows.filter((b) => b.status === 'confirmed');
        const totalBookings = confirmedBookings.length;

        const thisMonthBookings = confirmedBookings.filter((b) => {
          const bookingDate = new Date(b.created_at);
          return bookingDate >= firstDayOfMonth;
        });

        const thisMonthRevenue = thisMonthBookings.reduce((sum, b) => sum + Number(b.total_price || 0), 0);
        const newBookings = thisMonthBookings.length;

        const isUnapproved = (status: string) =>
          status === 'pending_approval' || status === 'pending';
        const missedBookings = rows.filter(
          (b) => isUnapproved(b.status) && isCheckInDatePast(b.check_in)
        );
        const newPending = rows.filter(
          (b) => isUnapproved(b.status) && !isCheckInDatePast(b.check_in)
        );
        const upcomingBookings = rows.filter((b) => {
          if (!b.check_in) return false;
          const checkIn = new Date(b.check_in);
          return ['accepted', 'confirmed'].includes(b.status) && checkIn >= today;
        });
        const previousBookings = rows.filter((b) => {
          if (!b.check_out) return false;
          const checkOut = new Date(b.check_out);
          return ['accepted', 'confirmed'].includes(b.status) && checkOut < today;
        });

        setBookingBuckets({
          new: newPending,
          upcoming: upcomingBookings,
          previous: previousBookings,
          missed: missedBookings,
        });
        setBookingSummary({
          new: newPending.length,
          upcoming: upcomingBookings.length,
          previous: previousBookings.length,
          missed: missedBookings.length,
        });

        const bucketForType = (type: HostBookingPanelType) =>
          type === 'new'
            ? newPending
            : type === 'upcoming'
              ? upcomingBookings
              : type === 'missed'
                ? missedBookings
                : previousBookings;

        setBookingDetails((current) =>
          current
            ? {
                ...current,
                bookings: bucketForType(current.type),
              }
            : null
        );

        setStats({
          totalProperties,
          activeListings,
          thisMonthRevenue,
          totalBookings,
          newBookings,
        });
      }
    } catch (error) {
      console.error('Error loading stats:', error);
    }
  }, [user?.id, hostScopeRevision]);

  useEffect(() => {
    if (user && properties.length >= 0) {
      loadStats();
    }
    // Remove selections for properties that no longer exist
    setSelectedProperties((prev) => prev.filter((id) => properties.some((p) => p.id === id)));
  }, [user?.id, properties.length, loadStats]);

  const togglePropertySelection = (propertyId: string) => {
    setSelectedProperties((prev) =>
      prev.includes(propertyId) ? prev.filter((id) => id !== propertyId) : [...prev, propertyId]
    );
  };

  const openBookingPanel = (type: HostBookingPanelType) => {
    const meta = {
      new: {
        title: 'New Booking Requests',
        description: 'Bookings awaiting approval',
      },
      upcoming: {
        title: 'Upcoming Bookings',
        description: 'Accepted bookings with future stays',
      },
      previous: {
        title: 'Previous Bookings',
        description: 'Completed stays',
      },
      missed: {
        title: 'Missed Bookings',
        description: 'Unapproved requests whose stay dates have passed',
      },
    }[type];

    setBookingDetails({
      type,
      title: meta.title,
      description: meta.description,
      bookings: bookingBuckets[type] || [],
    });
  };

  const formatDate = (date?: string) => {
    if (!date) return '—';
    return new Date(date).toLocaleDateString();
  };

  const handleHostCancelBooking = async (bookingId: string) => {
    const reason =
      window.prompt(
        'Why are you cancelling this booking? (e.g. guest did not pay in time)\n\nThis reason will be sent to the traveller.'
      ) || '';
    if (!reason.trim()) {
      toast.error('Cancellation reason is required.');
      return;
    }

    setBookingActionLoading(`cancel-${bookingId}`);
    try {
      const response = await fetch('/api/bookings/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingId, reason: reason.trim() }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to cancel booking');
      }
      toast.success('Booking cancelled. The traveller has been notified.');
      await loadStats();
    } catch (error: unknown) {
      console.error('Host cancel booking error:', error);
      toast.error(
        error instanceof Error ? error.message : 'Unable to cancel booking.'
      );
    } finally {
      setBookingActionLoading(null);
    }
  };

  const handleBookingAction = async (bookingId: string, action: 'accept' | 'reject') => {
    try {
      let reason: string | undefined;
      if (action === 'reject') {
        reason = window.prompt('Please provide a reason for rejecting this booking:') || '';
        if (!reason.trim()) {
          toast.error('Rejection reason is required.');
          return;
        }
      }

      setBookingActionLoading(`${action}-${bookingId}`);

      const response = await fetch(`/api/bookings/${action === 'accept' ? 'accept' : 'reject'}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookingId,
          ...(action === 'reject' ? { reason } : {}),
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || `Failed to ${action} booking`);
      }

      toast.success(
        action === 'accept' ? 'Booking approved and guest notified.' : 'Booking rejected and guest notified.'
      );
      await loadStats();
    } catch (error: any) {
      console.error('Booking action error:', error);
      toast.error(error.message || `Unable to ${action} booking.`);
    } finally {
      setBookingActionLoading(null);
    }
  };

  useEffect(() => {
    setBookingDetails((current) =>
      current
        ? {
          ...current,
          bookings: bookingBuckets[current.type] || [],
        }
        : null
    );
  }, [bookingBuckets]);

  useEffect(() => {
    if (!user) return;
    const scopeId = getHostScopeUserIdFromAuthOnly(user) || user.id;
    const supabase = createClient();
    const channel = supabase
      .channel(`host-summary-${scopeId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'bookings', filter: `host_id=eq.${scopeId}` },
        () => {
          loadStats();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [user?.id, hostScopeRevision, loadStats]);

  const clearSelectedProperties = () => setSelectedProperties([]);

  const selectAllProperties = () => {
    if (properties.length === 0) return;
    if (selectedProperties.length === properties.length) {
      setSelectedProperties([]);
    } else {
      setSelectedProperties(properties.map((p) => p.id));
    }
  };


  const handleBulkDelete = async () => {
    if (selectedProperties.length === 0) return;
    const idsToDelete = [...selectedProperties];
    if (
      !confirm(
        `Are you sure you want to delete ${idsToDelete.length} propert${idsToDelete.length === 1 ? 'y' : 'ies'}?`
      )
    ) {
      return;
    }

    try {
      const supabase = createClient();
      const { data: { user: supabaseUser }, error: authError } = await supabase.auth.getUser();

      if (authError) {
        console.log('[Bulk Delete] Auth error:', authError.message);
      }

      if (supabaseUser) {
        const hostScopeId = getHostScopeUserId(user, supabaseUser.id);
        const { error } = await supabase
          .from('properties')
          .delete()
          .in('id', idsToDelete)
          .eq('host_id', hostScopeId);

        if (error) {
          throw error;
        }
      } else {
        console.log('[Bulk Delete] No Supabase user available, using localStorage fallback');
      }

      const updatedProperties = properties.filter((p) => !idsToDelete.includes(p.id));
      setProperties(updatedProperties);

      if (user) {
        const scopeKey = supabaseUser
          ? getHostScopeUserId(user, supabaseUser.id)
          : getHostScopeUserIdFromAuthOnly(user) || user.id;
        writeHostPropertiesCache(
          scopeKey,
          updatedProperties as unknown as Record<string, unknown>[]
        );
      }

      setSelectedProperties([]);
      loadStats();
      toast.success(
        `Deleted ${idsToDelete.length} propert${idsToDelete.length === 1 ? 'y' : 'ies'} successfully`
      );
    } catch (error: any) {
      console.error('Error deleting properties:', error);
      toast.error(error.message || 'Failed to delete selected properties');
    }
  };

  const handleImportFromUrl = async () => {
    if (!importUrl.trim()) {
      toast.error('Please enter a valid URL');
      return;
    }

    setImporting(true);

    try {
      // Call the scraping API
      const response = await fetch('/api/scrape-property', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ url: importUrl }),
      });

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(result.error || 'Failed to import property');
      }

      const scrapedData = result.data;
      const meta = result.meta || {};

      // Check if user is logged in (works for both demo and Supabase users)
      if (!user) {
        toast.error('You must be logged in to import properties');
        setImporting(false);
        return;
      }

      // Try to get Supabase user for database operations
      const supabase = createClient();
      const { data: { user: supabaseUser } } = await supabase.auth.getUser();

      // Use Supabase user ID if available, otherwise use demo user ID
      // Admins supporting a host use the impersonation scope for host_id
      const userId = supabaseUser ? getHostScopeUserId(user, supabaseUser.id) : user.id;

      // Create imported property with scraped data
      // Generate a unique ID that includes user ID to avoid conflicts
      const propertyId = `${userId}_${Date.now()}`;
      // Extract location from scraped data
      let location = scrapedData.location || '';

      // If location is missing, try to extract from name (e.g., "Rental unit in Beloshi" -> "Beloshi")
      if (!location || location === 'Location not found') {
        if (scrapedData.name) {
          // Try Airbnb pattern: "Rental unit in Beloshi"
          const airbnbMatch = scrapedData.name.match(/in\s+(.+?)(?:\s*·|$)/i);
          if (airbnbMatch) {
            location = airbnbMatch[1].trim();
          } else {
            // Try Esca pattern: "The Netflix House – Fort Lauderdale, FL"
            const escaMatch = scrapedData.name.match(/[–-]\s*(.+?),\s*(FL|Florida)/i);
            if (escaMatch) {
              location = escaMatch[0].replace(/^[–-]\s*/, '').trim();
            }
          }
        }
      }

      console.log('[Properties] Location extraction:', {
        originalLocation: scrapedData.location,
        extractedLocation: location,
        propertyName: scrapedData.name,
        hasCoordinates: !!scrapedData.coordinates,
        coordinates: scrapedData.coordinates,
      });

      // Prepare imported property data for review page
      const importedPropertyData = {
        name: scrapedData.name || 'Imported Property',
        description: scrapedData.description || '',
        location: location || 'Location not found',
        bedrooms: scrapedData.bedrooms || 1,
        bathrooms: scrapedData.bathrooms || 1,
        beds: scrapedData.beds || 1,
        guests: scrapedData.guests || 2,
        price: scrapedData.price || 100,
        images: scrapedData.images || [],
        amenities: scrapedData.amenities || [],
        wellnessFriendly: scrapedData.wellnessFriendly || false,
        googleMapsUrl: scrapedData.googleMapsUrl,
        coordinates: scrapedData.coordinates,
      };

      // Store imported data in sessionStorage for the review page
      sessionStorage.setItem('importedPropertyData', JSON.stringify(importedPropertyData));
      // Also store the original URL for image URL normalization
      sessionStorage.setItem('importedPropertyUrl', importUrl);

      // Enhanced success message with more details
      const details = [];
      if (scrapedData.images?.length) details.push(`${scrapedData.images.length} photos`);
      if (scrapedData.amenities?.length) details.push(`${scrapedData.amenities.length} amenities`);
      if (scrapedData.guests) details.push(`${scrapedData.guests} guests`);
      if (scrapedData.bedrooms) details.push(`${scrapedData.bedrooms} bedrooms`);
      if (scrapedData.bathrooms) details.push(`${scrapedData.bathrooms} bathrooms`);

      const method = meta.scrapingMethod === 'puppeteer' ? '🚀 Browser automation' : '⚡ Fast mode';
      const duration = meta.duration ? ` (${(meta.duration / 1000).toFixed(1)}s)` : '';

      toast.success(`${method}${duration}\n✅ Imported: ${details.join(', ')}. Please review and publish!`, {
        duration: 5000,
      });
      setShowImportModal(false);
      setImportUrl('');

      // Redirect to review page
      router.push('/host/properties/import-review');
    } catch (error: any) {
      console.error('Import error:', error);
      toast.error(error.message || 'Failed to import property. Please try again.');
    } finally {
      setImporting(false);
    }
  };

  const handleTogglePublish = async (id: string, currentStatus: string) => {
    // Hosts control go-live: draft / inactive / legacy pending_approval → active in one step
    const newStatus = currentStatus === 'active' ? 'draft' : 'active';
    const property = properties.find((p) => p.id === id);

    if (!property) {
      toast.error('Property not found');
      return;
    }

    // Validate property before publishing
    if (newStatus === 'active') {
      const publishCheck = canPublish(property);
      if (!publishCheck.canPublish) {
        toast.error(`Cannot publish: ${publishCheck.reason}. Please complete all required fields first.`, {
          duration: 5000,
        });
        return;
      }
    }

    try {
      const supabase = createClient();
      const { data: { user: supabaseUser }, error: authError } = await supabase.auth.getUser();

      if (authError) {
        console.log('[Toggle Publish] Auth error:', authError.message);
      }

      if (supabaseUser) {
        const hostScopeId = getHostScopeUserId(user!, supabaseUser.id);
        const { error } = await supabase
          .from('properties')
          .update({ status: newStatus, updated_at: new Date().toISOString() })
          .eq('id', id)
          .eq('host_id', hostScopeId);

        if (error) {
          throw error;
        }
      } else {
        console.log('[Toggle Publish] No Supabase user available, using localStorage fallback');
      }

      const updatedProperties = properties.map(p =>
        p.id === id ? { ...p, status: newStatus as 'active' | 'draft' | 'inactive' | 'pending_approval' } : p
      );
      setProperties(updatedProperties);

      if (user) {
        const scopeKey = supabaseUser
          ? getHostScopeUserId(user, supabaseUser.id)
          : getHostScopeUserIdFromAuthOnly(user) || user.id;
        writeHostPropertiesCache(
          scopeKey,
          updatedProperties as unknown as Record<string, unknown>[]
        );
        console.log('[Toggle Publish] Property status synced to localStorage');
      }

      loadStats();
      toast.success(newStatus === 'active' ? 'Property published!' : 'Property unpublished');
    } catch (error: any) {
      console.error('Error toggling publish status:', error);
      toast.error(error.message || 'Failed to update property status');
    }
  };

  const listingShareUrl = (property: Property) => {
    if (typeof window === 'undefined') return `/listings/${property.id}`;
    if (property.customSlug) {
      return `${window.location.origin}/${property.customSlug}`;
    }
    return `${window.location.origin}/listings/${property.id}`;
  };

  const openSlugModal = (property: Property) => {
    setSlugModalProperty(property);
    setSlugDraft(property.customSlug || suggestPropertySlug(property.name));
  };

  const handleSaveCustomSlug = async (clear = false) => {
    if (!slugModalProperty) return;
    setSavingSlug(true);
    try {
      const response = await fetch(
        `/api/host/properties/${encodeURIComponent(slugModalProperty.id)}/slug`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ slug: clear ? '' : slugDraft }),
        }
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || 'Failed to save custom slug');
      }
      const nextSlug = typeof data.slug === 'string' && data.slug ? data.slug : null;
      const updated = properties.map((p) =>
        p.id === slugModalProperty.id ? { ...p, customSlug: nextSlug } : p
      );
      setProperties(updated);
      if (user) {
        writeHostPropertiesCache(
          getHostScopeUserIdFromAuthOnly(user) || user.id,
          updated as unknown as Record<string, unknown>[]
        );
      }
      setSlugModalProperty(nextSlug ? { ...slugModalProperty, customSlug: nextSlug } : null);
      if (nextSlug) setSlugDraft(nextSlug);
      toast.success(nextSlug ? 'Custom slug saved' : 'Custom slug removed');
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : 'Failed to save custom slug');
    } finally {
      setSavingSlug(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Are you sure you want to delete this property?')) return;

    try {
      const supabase = createClient();
      const { data: { user: supabaseUser }, error: authError } = await supabase.auth.getUser();

      if (authError) {
        console.log('[Delete] Auth error:', authError.message);
      }

      if (supabaseUser) {
        const hostScopeId = getHostScopeUserId(user!, supabaseUser.id);
        const { error } = await supabase
          .from('properties')
          .delete()
          .eq('id', id)
          .eq('host_id', hostScopeId);

        if (error) {
          throw error;
        }
      } else {
        console.log('[Delete] No Supabase user available, using localStorage fallback');
      }

      const updatedProperties = properties.filter(p => p.id !== id);
      setProperties(updatedProperties);

      if (user) {
        const scopeKey = supabaseUser
          ? getHostScopeUserId(user, supabaseUser.id)
          : getHostScopeUserIdFromAuthOnly(user) || user.id;
        writeHostPropertiesCache(
          scopeKey,
          updatedProperties as unknown as Record<string, unknown>[]
        );
      }

      loadStats();
      toast.success('Property deleted');
    } catch (error: any) {
      console.error('Error deleting property:', error);
      toast.error(error.message || 'Failed to delete property');
    }
  };

  const handleAddGoogleLocation = () => {
    if (selectedProperties.length === 0) {
      toast.error('Please select at least one property');
      return;
    }

    const selectedProps = properties.filter(p => selectedProperties.includes(p.id));
    setPropertiesForLocation(selectedProps.map(p => ({ id: p.id, name: p.name, url: p.googleMapsUrl || '' })));
    setShowGoogleLocationModal(true);
  };

  const handleGoogleLocationSubmit = async () => {
    setUpdatingLocations(true);
    const supabase = createClient();
    const { data: { user: supabaseUser } } = await supabase.auth.getUser();

    if (!supabaseUser || !user) {
      toast.error('You must be logged in to update locations');
      setUpdatingLocations(false);
      return;
    }

    const hostScopeId = getHostScopeUserId(user, supabaseUser.id);

    let successCount = 0;
    let errorCount = 0;

    for (const prop of propertiesForLocation) {
      if (!prop.url.trim()) {
        errorCount++;
        continue;
      }

      // Extract coordinates from Google Maps URL
      const { extractCoordinatesFromGoogleMapsUrl } = await import('@/lib/google-maps-utils');
      const coordinates = await extractCoordinatesFromGoogleMapsUrl(prop.url.trim());

      if (!coordinates) {
        console.error(`[Add Google Location] Failed to extract coordinates for ${prop.name} from URL: ${prop.url.trim()}`);
        toast.error(`Invalid Google Maps URL for ${prop.name}`);
        errorCount++;
        continue;
      }

      // Validate coordinates before saving
      if (isNaN(coordinates.lat) || isNaN(coordinates.lng) ||
        coordinates.lat < -90 || coordinates.lat > 90 ||
        coordinates.lng < -180 || coordinates.lng > 180) {
        console.error(`[Add Google Location] Invalid coordinates for ${prop.name}:`, coordinates);
        toast.error(`Invalid coordinates extracted for ${prop.name}`);
        errorCount++;
        continue;
      }

      console.log(`[Add Google Location] Updating ${prop.name} with coordinates:`, coordinates);

      // Update property with coordinates
      const { error } = await supabase
        .from('properties')
        .update({
          latitude: coordinates.lat,
          longitude: coordinates.lng,
          google_maps_url: prop.url.trim(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', prop.id)
        .eq('host_id', hostScopeId);

      if (error) {
        console.error(`[Add Google Location] Error updating ${prop.name}:`, error);
        toast.error(`Failed to update ${prop.name}`);
        errorCount++;
      } else {
        successCount++;
      }
    }

    setShowGoogleLocationModal(false);
    setPropertiesForLocation([]);
    setUpdatingLocations(false);

    if (successCount > 0) {
      toast.success(`Successfully updated locations for ${successCount} property(ies)`);
    }
    if (errorCount > 0) {
      toast.error(`Failed to update ${errorCount} property(ies)`);
    }

    // Reload properties to show updated coordinates
    await loadProperties();
    setSelectedProperties([]);
  };

  const handleAutoDetectLocations = async () => {
    if (selectedProperties.length === 0) return;

    setUpdatingLocations(true);
    const toastId = toast.loading(`Auto-detecting locations for ${selectedProperties.length} properties...`);

    try {
      const response = await fetch('/api/properties/auto-detect-location', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ propertyIds: selectedProperties }),
      });

      const data = await response.json();

      if (!response.ok) throw new Error(data.error || 'Failed to auto-detect locations');

      const { results, errors, summary } = data;

      if (summary.successful > 0) {
        toast.success(`Successfully updated ${summary.successful} property(ies)`, { id: toastId });
      } else if (summary.failed > 0) {
        toast.error(`Could not find precise locations for ${summary.failed} property(ies)`, { id: toastId });
      } else {
        toast.dismiss(toastId);
      }

      if (errors.length > 0) {
        console.error('[Auto-Detect] Some errors occurred:', errors);
      }

      await loadProperties();
      setSelectedProperties([]);
    } catch (error: any) {
      console.error('Auto-detect error:', error);
      toast.error(error.message || 'An error occurred during auto-detection', { id: toastId });
    } finally {
      setUpdatingLocations(false);
    }
  };

  const selectedCount = selectedProperties.length;
  const isAllSelected = properties.length > 0 && selectedCount === properties.length;

  if (loading || loadingProperties) {
    return (
      <div className="min-h-screen bg-gray-950 flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-emerald-500 mx-auto mb-4"></div>
          <p className="text-white">Loading properties...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-950 py-12">
      <HostImpersonationBanner />
      <div className="container mx-auto px-4">
        {/* Payout Settings Reminder Banner */}
        {hasPayoutSettings === false && (
          <div className="mb-6 bg-gradient-to-r from-amber-500/20 via-orange-500/20 to-red-500/20 border border-amber-500/40 rounded-2xl p-5 animate-in fade-in slide-in-from-top duration-500">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 bg-amber-500/20 rounded-xl flex items-center justify-center flex-shrink-0">
                <CreditCard className="text-amber-400" size={24} />
              </div>
              <div className="flex-1">
                <h3 className="text-amber-300 font-bold text-lg mb-1">Set Up Your Payout Account</h3>
                <p className="text-amber-200/80 text-sm mb-3">
                  You haven't configured your payout settings yet. To receive your earnings from VibesBnB, please add your bank account details.
                </p>
                <Link
                  href="/profile"
                  className="inline-flex items-center gap-2 px-4 py-2 bg-amber-500 hover:bg-amber-400 text-black font-semibold rounded-lg transition text-sm"
                >
                  <CreditCard size={16} />
                  Set Up Payout Account
                  <ArrowRight size={16} />
                </Link>
              </div>
              <button
                onClick={() => setHasPayoutSettings(null)}
                className="text-amber-400/60 hover:text-amber-400 transition p-1"
                title="Dismiss for now"
              >
                <X size={20} />
              </button>
            </div>
          </div>
        )}

        {/* Total beds — helps guests compare listings; separate from bedroom count */}
        {(() => {
          const missingBeds = properties.filter(
            (p) =>
              p.status !== 'inactive' &&
              !(typeof p.beds === 'number' && p.beds >= 1)
          );
          if (missingBeds.length === 0) return null;
          return (
            <div className="mb-6 bg-sky-500/10 border border-sky-500/35 rounded-2xl p-5">
              <div className="flex items-start gap-4">
                <div className="w-11 h-11 rounded-xl bg-sky-500/20 flex items-center justify-center shrink-0">
                  <Bed className="text-sky-300" size={22} />
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="text-sky-200 font-bold text-lg mb-1">Add total beds for your listings</h3>
                  <p className="text-sky-100/75 text-sm mb-3">
                    Guests see bedrooms and <strong className="text-sky-100">total beds</strong> separately (e.g. 2
                    bedrooms with 4 beds). Add the bed count on each property so search filters and listing details stay
                    accurate.
                  </p>
                  <ul className="space-y-2">
                    {missingBeds.slice(0, 8).map((p) => (
                      <li key={p.id} className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="text-white font-medium truncate max-w-[220px] sm:max-w-xs">{p.name}</span>
                        <Link
                          href={`/host/properties/${p.id}/edit`}
                          className="text-sky-300 hover:text-sky-200 font-semibold underline underline-offset-2"
                        >
                          Edit listing
                        </Link>
                      </li>
                    ))}
                  </ul>
                  {missingBeds.length > 8 && (
                    <p className="text-sky-200/60 text-xs mt-2">+ {missingBeds.length - 8} more — open each listing to add beds.</p>
                  )}
                </div>
              </div>
            </div>
          );
        })()}

        {/* Check-in / check-out times — warning only; listing stays active */}
        {(() => {
          const missingTimes = properties.filter(
            (p) => p.status !== 'inactive' && propertyMissingCheckInOutTimes(p)
          );
          if (missingTimes.length === 0) return null;
          return (
            <div className="mb-6 bg-amber-500/10 border border-amber-500/35 rounded-2xl p-5">
              <div className="flex items-start gap-4">
                <div className="w-11 h-11 rounded-xl bg-amber-500/20 flex items-center justify-center shrink-0">
                  <Clock className="text-amber-300" size={22} />
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="text-amber-200 font-bold text-lg mb-1">Add check-in &amp; check-out times</h3>
                  <p className="text-amber-100/75 text-sm mb-3">
                    Guests need to know when they can arrive and leave. Set standard times on each listing
                    (and optionally allow early check-in or late check-out).
                  </p>
                  <ul className="space-y-2">
                    {missingTimes.slice(0, 8).map((p) => (
                      <li key={p.id} className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="text-white font-medium truncate max-w-[220px] sm:max-w-xs">{p.name}</span>
                        <Link
                          href={`/host/properties/${p.id}/edit`}
                          className="text-amber-300 hover:text-amber-200 font-semibold underline underline-offset-2"
                        >
                          Edit listing
                        </Link>
                      </li>
                    ))}
                  </ul>
                  {missingTimes.length > 8 && (
                    <p className="text-amber-200/60 text-xs mt-2">
                      + {missingTimes.length - 8} more — open each listing to set times.
                    </p>
                  )}
                </div>
              </div>
            </div>
          );
        })()}

        {/* Header */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-8">
          <div>
            <h1 className="text-4xl font-bold text-white mb-2">My Properties</h1>
            <p className="text-gray-400">
              Manage your listings and earnings
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              onClick={() => {
                const profileUrl = `${window.location.origin}/host/${user?.id}`;
                navigator.clipboard.writeText(profileUrl);
                toast.success('Host profile link copied to clipboard!');
              }}
              className="px-4 py-2 bg-gray-800 text-white rounded-lg hover:bg-gray-700 transition flex items-center gap-2"
            >
              <Share2 size={20} />
              Share Profile
            </button>
            <Link
              href="/host/messages"
              className="relative px-4 py-2 bg-gray-800 text-white rounded-lg hover:bg-gray-700 transition flex items-center gap-2"
            >
              <span className="relative inline-flex">
                <MessageSquare size={20} />
                <UnreadMessageBadge count={unreadMessages} className="dark:ring-gray-800" />
              </span>
              Messages
            </Link>
            <Link
              href="/host/properties/bulk-import"
              className="px-4 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 transition flex items-center gap-2"
            >
              <Upload size={20} />
              Bulk Import
            </Link>
            <Link
              href="/host/properties/new"
              className="px-4 py-2 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 transition flex items-center gap-2"
            >
              <Plus size={20} />
              Add Property
            </Link>
          </div>
        </div>

        {/* Incomplete Properties Warning */}
        {(() => {
          const incompleteProperties = properties.filter(p => {
            const validation = validateProperty(p);
            return !validation.isComplete;
          });
          
          if (incompleteProperties.length === 0) return null;
          
          // Check if any active properties are incomplete (need auto-unpublish warning)
          const activeIncomplete = incompleteProperties.filter(p => p.status === 'active');
          
          return (
            <div className="mb-8 bg-red-500/10 border border-red-500/50 rounded-2xl p-6">
              <div className="flex items-start gap-4">
                <div className="w-12 h-12 bg-red-500/20 rounded-full flex items-center justify-center text-red-500 flex-shrink-0">
                  <AlertTriangle size={24} />
                </div>
                <div className="flex-1">
                  <h3 className="text-white font-bold text-lg mb-1">
                    {incompleteProperties.length} {incompleteProperties.length === 1 ? 'Property' : 'Properties'} Missing Required Information
                  </h3>
                  <p className="text-red-200/70 text-sm mb-4">
                    Properties cannot be published until all mandatory fields are completed. 
                    {activeIncomplete.length > 0 && (
                      <span className="text-red-400 font-semibold">
                        {' '}{activeIncomplete.length} active {activeIncomplete.length === 1 ? 'listing has' : 'listings have'} been set to draft.
                      </span>
                    )}
                  </p>
                  <div className="space-y-3">
                    {incompleteProperties.slice(0, 5).map(p => {
                      const validation = validateProperty(p);
                      return (
                        <div key={p.id} className="bg-red-500/20 rounded-lg p-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
                          <div>
                            <span className="text-white font-medium">{p.name}</span>
                            <p className="text-red-300/80 text-xs mt-1">
                              {getMissingFieldsSummary(validation.missingFields)}
                            </p>
                          </div>
                          <Link
                            href={`/host/properties/${p.id}/edit`}
                            className="px-4 py-2 bg-red-500/20 hover:bg-red-500/30 text-red-400 rounded-lg text-sm font-semibold transition flex items-center gap-2 self-start md:self-center"
                          >
                            <Edit size={14} />
                            Complete Listing
                          </Link>
                        </div>
                      );
                    })}
                    {incompleteProperties.length > 5 && (
                      <p className="text-red-400/50 text-sm">
                        + {incompleteProperties.length - 5} more properties need attention
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

        {/* Missing Type Warning (for properties that are otherwise complete) */}
        {(() => {
          const propertiesWithMissingType = properties.filter(p => {
            const validation = validateProperty(p);
            return validation.isComplete && (!p.type || p.type.trim() === '');
          });
          
          if (propertiesWithMissingType.length === 0) return null;
          
          return (
            <div className="mb-8 bg-amber-500/10 border border-amber-500/50 rounded-2xl p-6 flex flex-col md:flex-row items-center justify-between gap-6">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 bg-amber-500/20 rounded-full flex items-center justify-center text-amber-500 flex-shrink-0">
                  <Wand2 size={24} />
                </div>
                <div>
                  <h3 className="text-white font-bold text-lg">Improve your listings</h3>
                  <p className="text-amber-200/70 text-sm">
                    Some properties are missing a property type. Add it to help travelers find your stay!
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {propertiesWithMissingType
                  .slice(0, 3)
                  .map(p => (
                    <Link
                      key={p.id}
                      href={`/host/properties/${p.id}/edit`}
                      className="px-4 py-2 bg-amber-500/20 hover:bg-amber-500/30 text-amber-500 rounded-lg text-sm font-semibold transition flex items-center gap-2"
                    >
                      Edit {p.name.length > 15 ? p.name.substring(0, 15) + '...' : p.name}
                    </Link>
                  ))}
                {propertiesWithMissingType.length > 3 && (
                  <span className="text-amber-500/50 self-center text-sm ml-2">
                    + {propertiesWithMissingType.length - 3} more
                  </span>
                )}
              </div>
            </div>
          );
        })()}

        {/* Booking Snapshot */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 mb-6">
          <button
            onClick={() => openBookingPanel('new')}
            className={`bg-gray-900 border rounded-xl p-6 text-left transition ${bookingDetails?.type === 'new'
                ? 'border-blue-500 shadow-lg shadow-blue-500/30'
                : 'border-gray-800 hover:border-blue-500'
              }`}
          >
            <div className="flex items-center justify-between mb-2">
              <div>
                <h3 className="text-gray-400 text-sm font-medium">New Requests</h3>
                <p className="text-white text-2xl font-bold">{bookingSummary.new}</p>
              </div>
              <CalendarClock size={24} className="text-blue-400" />
            </div>
            <p className="text-xs text-gray-500">Bookings awaiting approval</p>
          </button>
          <button
            onClick={() => openBookingPanel('upcoming')}
            className={`bg-gray-900 border rounded-xl p-6 text-left transition ${bookingDetails?.type === 'upcoming'
                ? 'border-emerald-500 shadow-lg shadow-emerald-500/30'
                : 'border-gray-800 hover:border-emerald-500'
              }`}
          >
            <div className="flex items-center justify-between mb-2">
              <div>
                <h3 className="text-gray-400 text-sm font-medium">Upcoming</h3>
                <p className="text-white text-2xl font-bold">{bookingSummary.upcoming}</p>
              </div>
              <CalendarCheck size={24} className="text-emerald-400" />
            </div>
            <p className="text-xs text-gray-500">Accepted bookings with future stays</p>
          </button>
          <button
            onClick={() => openBookingPanel('previous')}
            className={`bg-gray-900 border rounded-xl p-6 text-left transition ${bookingDetails?.type === 'previous'
                ? 'border-purple-500 shadow-lg shadow-purple-500/30'
                : 'border-gray-800 hover:border-purple-500'
              }`}
          >
            <div className="flex items-center justify-between mb-2">
              <div>
                <h3 className="text-gray-400 text-sm font-medium">Previous</h3>
                <p className="text-white text-2xl font-bold">{bookingSummary.previous}</p>
              </div>
              <History size={24} className="text-purple-400" />
            </div>
            <p className="text-xs text-gray-500">Completed stays</p>
          </button>
          <button
            onClick={() => openBookingPanel('missed')}
            className={`bg-gray-900 border rounded-xl p-6 text-left transition ${bookingDetails?.type === 'missed'
                ? 'border-amber-500 shadow-lg shadow-amber-500/20'
                : 'border-gray-800 hover:border-amber-500'
              }`}
          >
            <div className="flex items-center justify-between mb-2">
              <div>
                <h3 className="text-gray-400 text-sm font-medium">Missed</h3>
                <p className="text-white text-2xl font-bold">{bookingSummary.missed}</p>
              </div>
              <CalendarX size={24} className="text-amber-400" />
            </div>
            <p className="text-xs text-gray-500">Unapproved requests past stay dates</p>
          </button>
        </div>
        {bookingDetails && (
          <div className="mb-8 bg-gray-900 border border-gray-800 rounded-2xl p-6">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-white text-xl font-semibold">{bookingDetails.title}</h3>
                <p className="text-gray-400 text-sm">{bookingDetails.description}</p>
              </div>
              <button
                onClick={() => setBookingDetails(null)}
                className="text-gray-400 hover:text-white flex items-center gap-1"
              >
                <X size={16} />
                Close
              </button>
            </div>
            {bookingDetails.bookings.length === 0 ? (
              <p className="text-gray-500 text-sm">No bookings in this category yet.</p>
            ) : (
              <div className="space-y-4">
                {bookingDetails.bookings.map((booking) => {
                  const isPending =
                    typeof booking.status === 'string' && booking.status.includes('pending');
                  const isMissed = bookingDetails.type === 'missed';
                  const acceptLoading = bookingActionLoading === `accept-${booking.id}`;
                  const rejectLoading = bookingActionLoading === `reject-${booking.id}`;
                  const cancelLoading = bookingActionLoading === `cancel-${booking.id}`;
                  const showHostCancel =
                    bookingDetails.type === 'upcoming' &&
                    ['accepted', 'confirmed'].includes(String(booking.status));

                  return (
                    <div
                      key={booking.id}
                      className="bg-gray-950 border border-gray-800 rounded-xl p-4 space-y-4"
                    >
                      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                        <div>
                          <p className="text-white font-semibold">{booking.property_name || 'Property'}</p>
                          <p className="text-gray-400 text-sm">{booking.guest_name || 'Guest'}</p>
                        </div>
                        <div className="flex flex-col md:flex-row md:items-center gap-4 text-sm text-gray-300">
                          <div>
                            <p className="text-gray-500 text-xs">Check-In</p>
                            <p className="font-medium">{formatDate(booking.check_in)}</p>
                          </div>
                          <div>
                            <p className="text-gray-500 text-xs">Check-Out</p>
                            <p className="font-medium">{formatDate(booking.check_out)}</p>
                          </div>
                          <div>
                            <p className="text-gray-500 text-xs">Value</p>
                            <p className="font-medium">
                              ${Number(booking.total_price || 0).toLocaleString()}
                            </p>
                          </div>
                        </div>
                      </div>

                      {isMissed && (
                        <p className="text-sm text-amber-200/90 bg-amber-500/10 border border-amber-500/20 rounded-lg px-3 py-2">
                          Stay dates passed — this request expired and can no longer be approved or rejected.
                        </p>
                      )}

                      {isPending && !isMissed && (
                        <div className="space-y-3">
                          <PendingBookingPayout
                            bookingId={booking.id}
                            checkIn={booking.check_in}
                            checkOut={booking.check_out}
                          />
                          <div className="flex flex-wrap gap-3">
                          <button
                            disabled={acceptLoading}
                            onClick={() => handleBookingAction(booking.id, 'accept')}
                            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-500 disabled:opacity-60"
                          >
                            {acceptLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                            Approve
                          </button>
                          <button
                            disabled={rejectLoading}
                            onClick={() => handleBookingAction(booking.id, 'reject')}
                            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-red-600 text-white text-sm font-semibold hover:bg-red-500 disabled:opacity-60"
                          >
                            {rejectLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                            Reject
                          </button>
                        </div>
                        </div>
                      )}

                      {showHostCancel && (
                        <div className="flex flex-wrap items-center gap-3 pt-1 border-t border-gray-800">
                          <p className="text-xs text-gray-500 flex-1 min-w-[200px]">
                            Cancel if the guest did not pay in time or you cannot host these dates.
                          </p>
                          <button
                            type="button"
                            disabled={cancelLoading}
                            onClick={() => handleHostCancelBooking(booking.id)}
                            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-red-500/50 text-red-400 text-sm font-semibold hover:bg-red-950/50 disabled:opacity-60"
                          >
                            {cancelLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                            Cancel booking
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Stats */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6 mb-8">
          <div className="bg-gray-900 border border-gray-800 rounded-xl p-6">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-gray-400 text-sm font-medium">Total Properties</h3>
              <Home size={20} className="text-emerald-500" />
            </div>
            <p className="text-3xl font-bold text-white">{stats.totalProperties}</p>
          </div>
          <div className="bg-gray-900 border border-gray-800 rounded-xl p-6">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-gray-400 text-sm font-medium">Active Listings</h3>
              <div className="w-2 h-2 bg-emerald-500 rounded-full"></div>
            </div>
            <p className="text-3xl font-bold text-white">{stats.activeListings}</p>
          </div>
          <div className="bg-gray-900 border border-gray-800 rounded-xl p-6">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-gray-400 text-sm font-medium">This Month</h3>
              {stats.newBookings > 0 && (
                <span className="text-emerald-500 text-sm">+{stats.newBookings}</span>
              )}
            </div>
            <p className="text-3xl font-bold text-white">
              ${stats.thisMonthRevenue.toLocaleString()}
            </p>
          </div>
          <div className="bg-gray-900 border border-gray-800 rounded-xl p-6">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-gray-400 text-sm font-medium">Total Bookings</h3>
              {stats.newBookings > 0 && (
                <span className="text-blue-500 text-sm">{stats.newBookings}</span>
              )}
            </div>
            <p className="text-3xl font-bold text-white">{stats.totalBookings}</p>
          </div>
        </div>

        {/* Properties List */}
        {properties.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-3 text-sm text-gray-300">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={isAllSelected}
                  onChange={selectAllProperties}
                  className="w-4 h-4 text-emerald-500 bg-gray-800 border-gray-700 rounded focus:ring-emerald-500"
                />
                Select All
              </label>
              {selectedCount > 0 && (
                <span className="text-gray-400">{selectedCount} selected</span>
              )}
            </div>
            {selectedCount > 0 && (
              <div className="flex items-center gap-2">
                <button
                  onClick={clearSelectedProperties}
                  className="px-3 py-2 text-sm text-gray-400 hover:text-white transition"
                >
                  Clear
                </button>
                <button
                  onClick={handleAutoDetectLocations}
                  disabled={updatingLocations}
                  className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                  title="Automatically find precise locations using Google Places"
                >
                  {updatingLocations ? (
                    <>
                      <Loader2 size={16} className="animate-spin" />
                      Detecting...
                    </>
                  ) : (
                    <>
                      <Wand2 size={16} />
                      Auto-Detect Locations
                    </>
                  )}
                </button>
                <button
                  onClick={handleAddGoogleLocation}
                  disabled={updatingLocations}
                  className="px-4 py-2 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 transition flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {updatingLocations ? (
                    <>
                      <Loader2 size={16} className="animate-spin" />
                      Updating...
                    </>
                  ) : (
                    <>
                      <Map size={16} />
                      Add Google Location
                    </>
                  )}
                </button>
                <button
                  onClick={handleBulkDelete}
                  className="px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 transition flex items-center gap-2"
                >
                  <Trash2 size={16} />
                  Delete Selected
                </button>
              </div>
            )}
          </div>
        )}

        {properties.length === 0 ? (
          <div className="bg-gray-900 border border-gray-800 rounded-xl p-12 text-center">
            <Home size={64} className="mx-auto text-gray-700 mb-4" />
            <h3 className="text-xl font-semibold text-white mb-2">No properties yet</h3>
            <p className="text-gray-400 mb-6">
              Get started by adding your first property or importing from an existing listing
            </p>
            <div className="flex gap-3 justify-center">
              <button
                onClick={() => setShowImportModal(true)}
                className="px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition flex items-center gap-2"
              >
                <Upload size={20} />
                Import from URL
              </button>
              <Link
                href="/host/properties/new"
                className="px-6 py-3 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 transition flex items-center gap-2"
              >
                <Plus size={20} />
                Add Property
              </Link>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {properties.map((property) => {
              const isSelected = selectedProperties.includes(property.id);
              return (
                <div
                  key={property.id}
                  className={`bg-gray-900 border ${isSelected ? 'border-emerald-500 ring-1 ring-emerald-500/40' : 'border-gray-800'} rounded-xl overflow-hidden hover:border-emerald-600 transition group`}
                >
                  {/* Image */}
                  <div className="relative h-48 bg-gray-800">
                    <div className="absolute bottom-3 left-3 z-10">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => togglePropertySelection(property.id)}
                        className="w-4 h-4 text-emerald-500 bg-gray-900/70 border-gray-600 rounded focus:ring-emerald-500"
                        aria-label={`Select ${property.name}`}
                      />
                    </div>
                    {property.images[0] && (
                      <img
                        src={property.images[0]}
                        alt={property.name}
                        className="w-full h-full object-cover"
                      />
                    )}
                    <div className="absolute top-3 right-3 flex flex-col items-end gap-1">
                      <span
                        className={`px-3 py-1 rounded-full text-xs font-semibold ${property.status === 'active'
                            ? 'bg-emerald-600 text-white'
                            : property.status === 'pending_approval'
                              ? 'bg-amber-500 text-white'
                              : property.status === 'draft'
                                ? 'bg-yellow-600 text-white'
                                : 'bg-gray-600 text-white'
                          }`}
                      >
                        {property.status === 'pending_approval'
                          ? 'Not published'
                          : property.status.charAt(0).toUpperCase() + property.status.slice(1)}
                      </span>
                      {(() => {
                        const validation = validateProperty(property);
                        if (!validation.isComplete) {
                          return (
                            <span className="px-2 py-1 rounded-full text-[10px] font-semibold bg-red-600 text-white flex items-center gap-1">
                              <AlertTriangle size={10} />
                              Incomplete
                            </span>
                          );
                        }
                        return null;
                      })()}
                      {propertyMissingCheckInOutTimes(property) && (
                        <span className="px-2 py-1 rounded-full text-[10px] font-semibold bg-amber-600 text-white flex items-center gap-1">
                          <Clock size={10} />
                          Missing times
                        </span>
                      )}
                    </div>
                    {property.wellnessFriendly && (
                      <div className="absolute top-3 left-3 bg-black/50 backdrop-blur-sm px-3 py-1 rounded-full">
                        <span className="text-white text-xs font-medium">🧘 Wellness-Friendly</span>
                      </div>
                    )}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        const url = listingShareUrl(property);
                        navigator.clipboard.writeText(url);
                        toast.success('Property link copied to clipboard!');
                      }}
                      className="absolute bottom-3 right-3 p-2 bg-black/60 backdrop-blur-sm text-white rounded-full hover:bg-emerald-600 transition-colors z-20"
                      title="Share Property"
                    >
                      <Share2 size={16} />
                    </button>
                  </div>

                  {/* Content */}
                  <div className="p-6">
                    <h3 className="text-xl font-semibold text-white mb-1 group-hover:text-emerald-500 transition">
                      {property.name}
                    </h3>
                    <div className="flex items-center gap-2 mb-3">
                      <p className="text-gray-400 text-sm">{property.location}</p>
                      {property.googleMapsUrl && (
                        <a
                          href={property.googleMapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-blue-500 hover:text-blue-400 text-xs"
                        >
                          📍 Map
                        </a>
                      )}
                    </div>

                    {/* Property Details */}
                    <div className="grid grid-cols-2 gap-2 mb-3 text-sm">
                      <span className="text-gray-400">🛏️ {property.bedrooms} bedroom{property.bedrooms !== 1 ? 's' : ''}</span>
                      <span className="text-gray-400">
                        🚿{' '}
                        {property.bathrooms != null && property.bathrooms >= 1
                          ? `${property.bathrooms} bath${property.bathrooms === 1 ? '' : 's'}`
                          : 'Bathrooms required'}
                      </span>
                      {property.beds && (
                        <span className="text-gray-400">🛌 {property.beds} bed{property.beds !== 1 ? 's' : ''}</span>
                      )}
                      {property.guests && (
                        <span className="text-gray-400">👥 {property.guests} guest{property.guests !== 1 ? 's' : ''}</span>
                      )}
                    </div>

                    {/* Amenities Preview */}
                    {property.amenities && property.amenities.length > 0 && (
                      <div className="mb-3">
                        <div className="flex flex-wrap gap-1">
                          {property.amenities.slice(0, 3).map((amenity, idx) => (
                            <span key={idx} className="text-xs bg-gray-800 text-gray-300 px-2 py-1 rounded">
                              {amenity}
                            </span>
                          ))}
                          {property.amenities.length > 3 && (
                            <span className="text-xs text-gray-500 px-2 py-1">
                              +{property.amenities.length - 3} more
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Price & Image Count */}
                    <div className="flex items-center justify-between mb-4 pt-3 border-t border-gray-800">
                      <div className="flex items-center gap-2">
                        <span className="text-white font-bold text-lg">
                          ${property.price}
                          <span className="text-gray-400 text-sm font-normal">/night</span>
                        </span>
                      </div>
                      {property.images.length > 0 && (
                        <span className="text-gray-500 text-xs">
                          📷 {property.images.length} photo{property.images.length !== 1 ? 's' : ''}
                        </span>
                      )}
                    </div>

                    {/* Actions */}
                    <div className="flex gap-2">
                      <Link
                        href={`/host/properties/${property.id}/edit`}
                        className="flex-1 px-4 py-2 bg-gray-800 text-white rounded-lg hover:bg-gray-700 transition flex items-center justify-center gap-2"
                      >
                        <Edit size={16} />
                        Edit
                      </Link>
                      <button
                        onClick={() => handleTogglePublish(property.id, property.status)}
                        disabled={(() => {
                          if (property.status === 'active') return false;
                          const validation = validateProperty(property);
                          return !validation.isComplete;
                        })()}
                        className={`px-4 py-2 rounded-lg transition flex items-center justify-center gap-2 ${property.status === 'active'
                            ? 'bg-yellow-600 hover:bg-yellow-700 text-white'
                            : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                          } ${(() => {
                            if (property.status === 'active') return '';
                            const validation = validateProperty(property);
                            return !validation.isComplete ? 'opacity-60 cursor-not-allowed' : '';
                          })()}`}
                        title={(() => {
                          if (property.status === 'active') return 'Unpublish';
                          const validation = validateProperty(property);
                          if (!validation.isComplete) {
                            return `Cannot publish: ${getMissingFieldsSummary(validation.missingFields)}`;
                          }
                          return 'Publish — listing goes live when status is active';
                        })()}
                      >
                        <Power size={16} />
                        {property.status === 'active' ? 'Unpublish' : 'Publish'}
                        {(() => {
                          const validation = validateProperty(property);
                          return !validation.isComplete && property.status !== 'active' ? (
                            <span className="ml-1 text-xs">⚠️</span>
                          ) : null;
                        })()}
                      </button>
                      <Link
                        href={property.customSlug ? `/${property.customSlug}` : `/listings/${property.id}`}
                        className="px-4 py-2 bg-gray-800 text-white rounded-lg hover:bg-gray-700 transition flex items-center justify-center"
                        target="_blank"
                        title="View Live Listing"
                      >
                        <ExternalLink size={16} />
                      </Link>
                      <button
                        onClick={() => {
                          const propertyUrl = listingShareUrl(property);
                          navigator.clipboard.writeText(propertyUrl);
                          toast.success('Property link copied to clipboard!');
                        }}
                        className="px-4 py-2 bg-gray-800 text-white rounded-lg hover:bg-gray-700 transition flex items-center justify-center"
                        title="Share Property"
                      >
                        <Share2 size={16} />
                      </button>
                      <button
                        onClick={() => handleDelete(property.id)}
                        className="px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 transition flex items-center justify-center"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>

                    <div className="mt-4 pt-3 border-t border-gray-800 flex flex-wrap gap-2">
                      <Link
                        href={`/host/properties/${property.id}/edit#availability-ical`}
                        className="flex-1 min-w-[10rem] px-4 py-2.5 rounded-lg bg-sky-600/90 hover:bg-sky-500 text-white text-sm font-semibold transition flex items-center justify-center gap-2"
                      >
                        <CalendarClock size={17} aria-hidden />
                        Calendar / iCal sync
                      </Link>
                      <button
                        type="button"
                        onClick={() => openSlugModal(property)}
                        className="flex-1 min-w-[10rem] px-4 py-2.5 rounded-lg bg-gray-800 hover:bg-gray-700 text-white text-sm font-semibold transition flex items-center justify-center gap-2"
                      >
                        <Link2 size={17} aria-hidden />
                        {property.customSlug ? 'Edit custom slug' : 'Add custom slug'}
                      </button>
                    </div>
                    {property.customSlug && (
                      <p className="mt-2 text-xs text-emerald-400/90 truncate" title={`/${property.customSlug}`}>
                        vibesbnb.com/{property.customSlug}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Google Location Modal */}
      {showGoogleLocationModal && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-gray-900 border border-gray-800 rounded-xl max-w-2xl w-full p-6 max-h-[90vh] overflow-y-auto">
            <h2 className="text-2xl font-bold text-white mb-4">Add Google Maps Location</h2>
            <p className="text-gray-400 mb-6">
              Paste Google Maps URLs for the selected properties. We'll extract the precise coordinates automatically.
            </p>

            <div className="bg-blue-900/20 border border-blue-600/50 rounded-lg p-4 mb-6">
              <p className="text-sm text-blue-300">
                <strong>Tip:</strong> Copy the Google Maps URL from the property's original listing page, or search for the address on Google Maps and copy the URL.
              </p>
            </div>

            <div className="space-y-4 mb-6">
              {propertiesForLocation.map((prop, index) => (
                <div key={prop.id} className="bg-gray-800 rounded-lg p-4">
                  <label className="block text-sm font-medium text-gray-300 mb-2">
                    {prop.name}
                  </label>
                  <input
                    type="url"
                    value={prop.url}
                    onChange={(e) => {
                      const updated = [...propertiesForLocation];
                      updated[index].url = e.target.value;
                      setPropertiesForLocation(updated);
                    }}
                    placeholder="https://www.google.com/maps/@25.7616798,-80.1917902,15z or https://maps.google.com/?q=25.7616798,-80.1917902"
                    className="w-full px-4 py-3 bg-gray-700 border border-gray-600 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-transparent text-white placeholder-gray-500"
                  />
                </div>
              ))}
            </div>

            <div className="flex gap-3">
              <button
                onClick={() => {
                  setShowGoogleLocationModal(false);
                  setPropertiesForLocation([]);
                }}
                className="flex-1 px-4 py-3 bg-gray-800 text-white rounded-lg hover:bg-gray-700 transition"
              >
                Cancel
              </button>
              <button
                onClick={handleGoogleLocationSubmit}
                disabled={updatingLocations || propertiesForLocation.every(p => !p.url.trim())}
                className="flex-1 px-4 py-3 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 transition disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                {updatingLocations ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    Updating...
                  </>
                ) : (
                  <>
                    <Map size={16} />
                    Save Locations
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Import Modal */}
      {showImportModal && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-gray-900 border border-gray-800 rounded-xl max-w-2xl w-full p-6">
            <h2 className="text-2xl font-bold text-white mb-4">Import Property from URL</h2>
            <p className="text-gray-400 mb-6">
              Paste your Airbnb or other vacation rental listing URL.
              We'll automatically extract all the important details for you!
            </p>

            {/* URL Input */}
            <div className="mb-6">
              <label className="block text-sm font-medium text-gray-300 mb-2">
                Property URL
              </label>
              <input
                type="url"
                value={importUrl}
                onChange={(e) => setImportUrl(e.target.value)}
                placeholder="https://www.airbnb.com/rooms/12345678"
                className="w-full px-4 py-3 bg-gray-800 border border-gray-700 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-white placeholder-gray-500"
              />
              <p className="text-xs text-gray-500 mt-2">
                🎯 Best results with Airbnb URLs. Also supports Booking.com, VRBO, and other platforms.
              </p>
            </div>

            {/* Info */}
            <div className="bg-gradient-to-r from-blue-900/30 to-purple-900/30 border border-blue-600/50 rounded-lg p-4 mb-6">
              <div className="flex items-start gap-3">
                <div className="text-2xl">🚀</div>
                <div>
                  <p className="text-sm text-blue-300 mb-2">
                    <strong>Advanced Browser Automation</strong>
                  </p>
                  <ul className="text-sm text-blue-200 space-y-1 ml-4">
                    <li>📷 <strong>All property photos</strong> (including lazy-loaded images)</li>
                    <li>🏠 Bedrooms, bathrooms, beds, and guest capacity</li>
                    <li>✨ Complete list of amenities</li>
                    <li>📍 Location with Google Maps integration</li>
                    <li>📝 Property name and description</li>
                  </ul>
                  <p className="text-xs text-blue-300 mt-3">
                    💡 For Airbnb URLs, we use browser automation to scroll and load ALL images!
                  </p>
                </div>
              </div>
            </div>

            {/* Actions */}
            <div className="flex gap-3">
              <button
                onClick={() => {
                  setShowImportModal(false);
                  setImportUrl('');
                }}
                className="flex-1 px-4 py-3 bg-gray-800 text-white rounded-lg hover:bg-gray-700 transition"
                disabled={importing}
              >
                Cancel
              </button>
              <button
                onClick={handleImportFromUrl}
                disabled={importing || !importUrl.trim()}
                className="flex-1 px-4 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                {importing ? (
                  <>
                    <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    Importing...
                  </>
                ) : (
                  <>
                    <Upload size={20} />
                    Import Property
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {slugModalProperty && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-gray-900 border border-gray-800 rounded-xl max-w-lg w-full p-6">
            <div className="flex items-start justify-between gap-3 mb-2">
              <h2 className="text-2xl font-bold text-white">Custom slug</h2>
              <button
                type="button"
                onClick={() => setSlugModalProperty(null)}
                className="text-gray-400 hover:text-white"
                aria-label="Close"
              >
                <X size={20} />
              </button>
            </div>
            <p className="text-gray-400 text-sm mb-4">
              Share {slugModalProperty.name} as a short link on vibesbnb.com. Visitors are sent to the listing page.
            </p>
            <label className="block text-sm font-medium text-gray-300 mb-2" htmlFor="custom-property-slug">
              Slug
            </label>
            <div className="flex items-center gap-2 mb-2">
              <span className="text-gray-500 text-sm shrink-0">vibesbnb.com/</span>
              <input
                id="custom-property-slug"
                type="text"
                value={slugDraft}
                onChange={(e) => setSlugDraft(e.target.value)}
                placeholder="villa-dream-vibe"
                className="flex-1 px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-white placeholder-gray-500 focus:ring-2 focus:ring-emerald-500 focus:border-transparent"
              />
            </div>
            <p className="text-xs text-gray-500 mb-6">
              Lowercase letters, numbers, and hyphens. Example: villa-chic-vibe
            </p>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => handleSaveCustomSlug(false)}
                disabled={savingSlug || !slugDraft.trim()}
                className="flex-1 min-w-[8rem] px-4 py-3 bg-emerald-600 text-white rounded-lg hover:bg-emerald-500 transition disabled:opacity-50"
              >
                {savingSlug ? 'Saving…' : 'Save slug'}
              </button>
              {slugModalProperty.customSlug && (
                <button
                  type="button"
                  onClick={() => {
                    const url = `${window.location.origin}/${slugModalProperty.customSlug}`;
                    navigator.clipboard.writeText(url);
                    toast.success('Custom link copied');
                  }}
                  className="px-4 py-3 bg-gray-800 text-white rounded-lg hover:bg-gray-700 transition flex items-center gap-2"
                >
                  <Copy size={16} />
                  Copy link
                </button>
              )}
              {slugModalProperty.customSlug && (
                <button
                  type="button"
                  onClick={() => handleSaveCustomSlug(true)}
                  disabled={savingSlug}
                  className="px-4 py-3 bg-gray-800 text-red-300 rounded-lg hover:bg-gray-700 transition"
                >
                  Remove
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function PendingBookingPayout({
  bookingId,
  checkIn,
  checkOut,
}: {
  bookingId: string;
  checkIn?: string;
  checkOut?: string;
}) {
  const { preview, loading } = useHostPayoutPreview({
    bookingId,
    checkIn,
    checkOut,
  });
  return <HostPayoutBreakdown preview={preview} loading={loading} />;
}



