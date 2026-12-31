'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter, useSearchParams } from 'next/navigation';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { AdminHorizontalSlider } from '@/components/admin/AdminScrollSlider';
import { isAdminUser } from '@/lib/auth/isAdmin';
import {
  Search,
  Home,
  MapPin,
  Star,
  Edit,
  Eye,
  Wand2,
  Loader2,
  CheckCircle,
  XCircle,
  Clock,
  Trash2,
  X,
  PanelRight,
  Image as ImageIcon,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { getHeadersForAdminFetch } from '@/lib/supabase/adminSession';
import Link from 'next/link';
import { setImpersonatedHost } from '@/lib/adminHostImpersonation';
import { useAdminDataLoad } from '@/lib/admin/useAdminDataLoad';
import { AdminTeamReviewForm } from '@/components/admin/AdminTeamReviewForm';

interface Property {
  id: string;
  name: string;
  title: string;
  location: string;
  price: number;
  rating: number;
  images: string[];
  cover_image?: string | null;
  amenities: string[];
  bedrooms?: number;
  bathrooms?: number;
  beds?: number;
  guests?: number;
  status: string;
  host_id?: string;
  host_email?: string;
  host_name?: string;
  description?: string;
  wellness_friendly?: boolean;
  created_at: string;
}

function propertyCoverSrc(property: Pick<Property, 'cover_image' | 'images'>): string | null {
  if (typeof property.cover_image === 'string' && property.cover_image.trim()) {
    return property.cover_image.trim();
  }
  if (Array.isArray(property.images) && property.images.length > 0) {
    const first = property.images[0];
    return typeof first === 'string' && first.trim() ? first.trim() : null;
  }
  return null;
}

export default function ManageListingsPage() {
  const { user, session, loading } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [properties, setProperties] = useState<Property[]>([]);
  const [filteredProperties, setFilteredProperties] = useState<Property[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [totalListings, setTotalListings] = useState(0);
  const [isFetchingPage, setIsFetchingPage] = useState(false);
  const [filters, setFilters] = useState({
    city: '',
    minPrice: '',
    maxPrice: '',
    status: searchParams.get('status') || 'all',
  });

  useEffect(() => {
    if (!loading && !user) {
      router.push('/login');
    }
    if (!loading && user && !isAdminUser(user)) {
      router.push('/');
    }
  }, [user, loading, router]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
    }, 350);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    let filtered = properties;

    // City filter
    if (filters.city) {
      filtered = filtered.filter((p) =>
        p.location?.toLowerCase().includes(filters.city.toLowerCase())
      );
    }

    // Price filters
    if (filters.minPrice) {
      filtered = filtered.filter((p) => p.price >= Number(filters.minPrice));
    }
    if (filters.maxPrice) {
      filtered = filtered.filter((p) => p.price <= Number(filters.maxPrice));
    }

    setFilteredProperties(filtered);
  }, [filters.city, filters.minPrice, filters.maxPrice, properties]);

  const loadProperties = useCallback(
    async (
      targetPage = currentPage,
      targetPageSize = pageSize,
      targetStatus = filters.status,
      targetSearch = debouncedSearch
    ) => {
      try {
        setIsFetchingPage(true);
        const headers = await getHeadersForAdminFetch(session);
        if (!headers.Authorization)
          throw new Error('No valid session — please sign in again.');

        const offset = Math.max(0, (targetPage - 1) * targetPageSize);
        const statusParam = targetStatus || 'all';
        const searchParam = targetSearch ? `&search=${encodeURIComponent(targetSearch)}` : '';

        const response = await fetch(
          `/api/admin/properties?limit=${targetPageSize}&offset=${offset}&status=${encodeURIComponent(statusParam)}${searchParam}`,
          { headers: { ...headers } }
        );
        const payload = await response.json().catch(() => ({}));

        if (!response.ok) {
          throw new Error(
            payload.error || `Failed to load properties (HTTP ${response.status})`
          );
        }

        setLoadError(null);
        if (typeof payload.total === 'number') {
          setTotalListings(payload.total);
        }

        const propertiesWithHosts = (payload.properties || []).map((property: any) => {
          let hostInfo = {};
          if (property.host_id) {
            hostInfo = {
              host_email: `host-${property.host_id.substring(0, 8)}@example.com`,
              host_name: `Host ${property.host_id.substring(0, 8)}`,
            };
          }
          return { ...property, ...hostInfo };
        });

        setProperties(propertiesWithHosts);
        setFilteredProperties(propertiesWithHosts);
      } catch (error) {
        console.error('Error loading properties:', error);
        const message =
          error instanceof Error && error.message ? error.message : 'Failed to load properties';
        setLoadError(message);
        toast.error(message);
      } finally {
        setIsFetchingPage(false);
      }
    },
    [session, currentPage, pageSize, filters.status, debouncedSearch]
  );

  const { initialLoading: loadingProperties, reload: reloadProperties } = useAdminDataLoad(
    user?.id,
    Boolean(user && isAdminUser(user) && session?.access_token),
    loadProperties
  );

  const isFirstMountRef = useRef(true);
  useEffect(() => {
    if (isFirstMountRef.current) {
      isFirstMountRef.current = false;
      return;
    }
    if (user && isAdminUser(user) && session?.access_token) {
      void loadProperties(currentPage, pageSize, filters.status, debouncedSearch);
    }
  }, [currentPage, pageSize, filters.status, debouncedSearch]);

  const [syncing, setSyncing] = useState(false);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [selectedProperty, setSelectedProperty] = useState<Property | null>(null);
  const [editForm, setEditForm] = useState({
    name: '',
    location: '',
    price: '',
    status: 'draft',
    description: '',
    bedrooms: '',
    bathrooms: '',
    guests: '',
  });
  const [savingQuickEdit, setSavingQuickEdit] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [migratingPhotos, setMigratingPhotos] = useState(false);
  const [migratingAllPhotos, setMigratingAllPhotos] = useState(false);
  const [selectedPhotoIds, setSelectedPhotoIds] = useState<Set<string>>(new Set());

  const openPropertyManagement = async (property: Property) => {
    setSelectedProperty(property);
    setEditForm({
      name: (property.name || property.title || '').trim(),
      location: (property.location || '').trim(),
      price: String(property.price ?? ''),
      status: property.status || 'draft',
      description: (property.description || '').trim(),
      bedrooms: property.bedrooms != null ? String(property.bedrooms) : '',
      bathrooms: property.bathrooms != null ? String(property.bathrooms) : '',
      guests: property.guests != null ? String(property.guests) : '',
    });

    try {
      const headers = await getHeadersForAdminFetch(session);
      if (!headers.Authorization) return;
      const response = await fetch(
        `/api/admin/properties?propertyId=${encodeURIComponent(property.id)}`,
        { headers: { ...headers } }
      );
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Failed to load listing details');
      const detail = payload.property as Property;
      setSelectedProperty((prev) => (prev ? { ...prev, ...detail } : detail));
      setEditForm((prev) => ({
        ...prev,
        description: (detail.description || prev.description || '').trim(),
      }));
    } catch (error) {
      console.error('Error loading property detail:', error);
    }
  };

  useEffect(() => {
    const propertyId = searchParams.get('property');
    if (!propertyId || properties.length === 0) return;
    const match = properties.find((p) => p.id === propertyId);
    if (match) openPropertyManagement(match);
  }, [searchParams, properties]);

  const handleSaveQuickEdit = async () => {
    if (!selectedProperty) return;
    if (editForm.price !== '' && !Number.isFinite(Number(editForm.price))) {
      toast.error('Please enter a valid price');
      return;
    }
    setSavingQuickEdit(true);
    try {
      const authHeaders = await getHeadersForAdminFetch(session);
      if (!authHeaders.Authorization) throw new Error('No valid session — please sign in again.');
      const response = await fetch('/api/admin/properties', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify({
          propertyId: selectedProperty.id,
          name: editForm.name.trim(),
          title: editForm.name.trim(),
          location: editForm.location.trim(),
          price: editForm.price === '' ? undefined : Number(editForm.price),
          description: editForm.description,
          status: editForm.status,
          bedrooms: editForm.bedrooms === '' ? undefined : editForm.bedrooms,
          bathrooms: editForm.bathrooms === '' ? undefined : editForm.bathrooms,
          guests: editForm.guests === '' ? undefined : editForm.guests,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to save');
      toast.success('Listing updated');
      await reloadProperties({ silent: true });
      setSelectedProperty((prev) =>
        prev
          ? {
              ...prev,
              name: editForm.name.trim(),
              title: editForm.name.trim(),
              location: editForm.location.trim(),
              price: editForm.price === '' ? prev.price : Number(editForm.price),
              description: editForm.description,
              status: editForm.status,
            }
          : null
      );
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to save');
    } finally {
      setSavingQuickEdit(false);
    }
  };

  /**
   * Photos saved as base64 never reach the listing gallery, which accepts http(s) URLs only.
   * The API migrates a few photos per call, so keep calling until nothing is left.
   */
  const migratePropertyPhotos = useCallback(
    async (
      propertyId: string,
      onProgress?: (moved: number, remaining: number) => void
    ): Promise<{ moved: number; unfinished: boolean }> => {
      let moved = 0;

      for (let pass = 0; pass < 60; pass++) {
        const response = await fetch(
          `/api/host/properties/${encodeURIComponent(propertyId)}/images/migrate`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ limit: 6 }),
          }
        );
        const payload = (await response.json().catch(() => ({}))) as {
          migrated?: number;
          remaining?: number;
          error?: string;
        };

        if (!response.ok) {
          throw new Error(payload.error || `Photo migration failed (${response.status})`);
        }

        moved += payload.migrated ?? 0;
        if (!payload.remaining) return { moved, unfinished: false };
        onProgress?.(moved, payload.remaining);
      }

      return { moved, unfinished: true };
    },
    []
  );

  const handleMigratePhotos = async (property: Property) => {
    setMigratingPhotos(true);
    const toastId = 'migrate-photos';
    toast.loading('Moving photos to storage…', { id: toastId });

    try {
      const { moved, unfinished } = await migratePropertyPhotos(
        property.id,
        (done, remaining) => {
          toast.loading(`Moving photos to storage… ${done} done, ${remaining} left`, {
            id: toastId,
          });
        }
      );

      if (unfinished) {
        toast.success(`Moved ${moved} photos. Run it again to finish the rest.`, { id: toastId });
      } else {
        toast.success(
          moved > 0
            ? `Moved ${moved} photo${moved === 1 ? '' : 's'} to storage.`
            : 'Photos are already stored as URLs.',
          { id: toastId }
        );
      }
      await reloadProperties({ silent: true });
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : 'Photo migration failed', {
        id: toastId,
      });
    } finally {
      setMigratingPhotos(false);
    }
  };

  /** Every listing id, paged, so the bulk pass also covers listings not in the current filter. */
  const fetchAllPropertyIds = useCallback(async (): Promise<string[]> => {
    const headers = await getHeadersForAdminFetch(session);
    if (!headers.Authorization) throw new Error('No valid session — please sign in again.');

    const ids: string[] = [];
    // 50 matches the API's PostgREST fallback cap, so `hasMore` stays accurate while paging.
    const pageSize = 50;

    for (let offset = 0; offset < 5000; offset += pageSize) {
      const response = await fetch(
        `/api/admin/properties?limit=${pageSize}&offset=${offset}`,
        { headers: { ...headers } }
      );
      const payload = (await response.json().catch(() => ({}))) as {
        properties?: Array<{ id?: unknown }>;
        hasMore?: boolean;
        error?: string;
      };

      if (!response.ok) throw new Error(payload.error || 'Failed to list properties');

      for (const row of payload.properties ?? []) {
        if (typeof row.id === 'string') ids.push(row.id);
      }
      if (!payload.hasMore) break;
    }

    return ids;
  }, [session]);

  const togglePhotoSelection = (id: string) => {
    setSelectedPhotoIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const visibleIds = filteredProperties.map((p) => p.id);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedPhotoIds.has(id));
  const someVisibleSelected = visibleIds.some((id) => selectedPhotoIds.has(id));

  const toggleSelectAllVisible = () => {
    setSelectedPhotoIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        visibleIds.forEach((id) => next.delete(id));
      } else {
        visibleIds.forEach((id) => next.add(id));
      }
      return next;
    });
  };

  const migratePhotosForIds = async (ids: string[]) => {
    setMigratingAllPhotos(true);
    const toastId = 'migrate-photos-bulk';

    try {
      if (ids.length === 0) {
        toast.error('Select at least one listing first', { id: toastId });
        return;
      }

      toast.loading(`Moving photos for ${ids.length} listing${ids.length === 1 ? '' : 's'}…`, {
        id: toastId,
      });

      let totalMoved = 0;
      let listingsChanged = 0;
      const failures: string[] = [];

      for (let i = 0; i < ids.length; i++) {
        const label = `Listing ${i + 1}/${ids.length}`;
        toast.loading(`${label} — ${totalMoved} photos moved`, { id: toastId });

        try {
          const { moved } = await migratePropertyPhotos(ids[i], (done, remaining) => {
            toast.loading(`${label} — ${totalMoved + done} moved, ${remaining} left here`, {
              id: toastId,
            });
          });
          totalMoved += moved;
          if (moved > 0) listingsChanged += 1;
        } catch (error: unknown) {
          failures.push(ids[i]);
          console.error('[migrate-photos-bulk]', ids[i], error);
        }
      }

      const summary = `Moved ${totalMoved} photo${totalMoved === 1 ? '' : 's'} across ${listingsChanged} listing${listingsChanged === 1 ? '' : 's'}.`;
      if (failures.length > 0) {
        toast.error(`${summary} ${failures.length} listing(s) failed — see console.`, {
          id: toastId,
          duration: 10000,
        });
      } else {
        toast.success(summary, { id: toastId, duration: 8000 });
      }
      await reloadProperties({ silent: true });
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : 'Photo migration failed', {
        id: toastId,
      });
    } finally {
      setMigratingAllPhotos(false);
    }
  };

  const handleMigrateSelectedPhotos = async () => {
    const ids = [...selectedPhotoIds];
    if (ids.length === 0) {
      toast.error('Select at least one listing first');
      return;
    }
    if (
      !confirm(
        `Move photos to storage for ${ids.length} selected listing${ids.length === 1 ? '' : 's'}? Keep this tab open until it finishes.`
      )
    ) {
      return;
    }
    await migratePhotosForIds(ids);
  };

  const handleMigrateAllPhotos = async () => {
    if (
      !confirm(
        'Move photos to storage for every listing? This can take several minutes — keep this tab open until it finishes.'
      )
    ) {
      return;
    }

    const toastId = 'migrate-photos-bulk';
    setMigratingAllPhotos(true);
    toast.loading('Listing properties…', { id: toastId });

    try {
      const ids = await fetchAllPropertyIds();
      await migratePhotosForIds(ids);
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : 'Photo migration failed', {
        id: toastId,
      });
      setMigratingAllPhotos(false);
    }
  };

  const handleDeleteProperty = async (property: Property) => {
    if (
      !confirm(
        `Delete "${property.name || property.title}"? This cannot be undone. Related bookings may fail if they reference this listing.`
      )
    ) {
      return;
    }
    setDeletingId(property.id);
    try {
      const authHeaders = await getHeadersForAdminFetch(session);
      if (!authHeaders.Authorization) throw new Error('No valid session — please sign in again.');
      const response = await fetch(
        `/api/admin/properties?propertyId=${encodeURIComponent(property.id)}`,
        {
          method: 'DELETE',
          headers: { ...authHeaders },
        }
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to delete');
      toast.success('Listing deleted');
      if (selectedProperty?.id === property.id) setSelectedProperty(null);
      await reloadProperties({ silent: true });
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to delete');
    } finally {
      setDeletingId(null);
    }
  };

  const handleApproveProperty = async (propertyId: string) => {
    setApprovingId(propertyId);
    try {
      const authHeaders = await getHeadersForAdminFetch(session);
      if (!authHeaders.Authorization)
        throw new Error('No valid session — please sign in again.');
      const response = await fetch('/api/admin/properties', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify({
          propertyId,
          status: 'active',
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to approve property');

      toast.success('Property approved and published!');
      await reloadProperties({ silent: true });
      if (selectedProperty?.id === propertyId) {
        setSelectedProperty((prev) => (prev ? { ...prev, status: 'active' } : null));
        setEditForm((f) => ({ ...f, status: 'active' }));
      }
    } catch (error: any) {
      console.error('Error approving property:', error);
      toast.error('Failed to approve property');
    } finally {
      setApprovingId(null);
    }
  };

  const handleRejectProperty = async (propertyId: string) => {
    const reason = prompt('Please provide a reason for rejection (optional):');
    
    setApprovingId(propertyId);
    try {
      const authHeaders = await getHeadersForAdminFetch(session);
      if (!authHeaders.Authorization)
        throw new Error('No valid session — please sign in again.');
      const response = await fetch('/api/admin/properties', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify({
          propertyId,
          status: 'draft',
          rejectionReason: reason || 'Property did not meet our listing requirements.',
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to reject property');

      toast.success('Property rejected and moved to draft');
      await reloadProperties({ silent: true });
      if (selectedProperty?.id === propertyId) {
        setSelectedProperty((prev) => (prev ? { ...prev, status: 'draft' } : null));
        setEditForm((f) => ({ ...f, status: 'draft' }));
      }
    } catch (error: any) {
      console.error('Error rejecting property:', error);
      toast.error('Failed to reject property');
    } finally {
      setApprovingId(null);
    }
  };

  const handleSyncAllCoordinates = async () => {
    if (!confirm('This will attempt to find precise coordinates for ALL properties using their Google Maps URLs. Proceed?')) return;

    setSyncing(true);
    const toastId = toast.loading('Syncing coordinates for all properties...');

    try {
      const response = await fetch('/api/properties/auto-detect-location', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ propertyIds: 'all' }),
      });

      const data = await response.json();

      if (!response.ok) throw new Error(data.error || 'Failed to sync coordinates');

      toast.success(`Successfully synced ${data.summary.successful} property(ies)`, { id: toastId });
      await reloadProperties({ silent: true });
    } catch (error: any) {
      console.error('Sync error:', error);
      toast.error(error.message || 'An error occurred during sync', { id: toastId });
    } finally {
      setSyncing(false);
    }
  };

  if (loading || loadingProperties) {
    return (
      <AdminLayout>
        <div className="flex items-center justify-center h-64">
          <div className="text-gray-600">Loading...</div>
        </div>
      </AdminLayout>
    );
  }

  if (!user || !isAdminUser(user)) {
    return null;
  }

  return (
    <AdminLayout>
      <div>
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-6">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Property Management</h1>
            <p className="text-sm text-gray-500 mt-1">
              Check listings to move only those photos to storage, or open a listing to edit it.
            </p>
          </div>
          <AdminHorizontalSlider ariaLabel="Slide property actions" className="w-full lg:w-auto" stepPx={180}>
            <div className="flex lg:flex-wrap items-center lg:justify-end gap-3 w-max lg:w-auto">
              <button
                type="button"
                onClick={handleMigrateSelectedPhotos}
                disabled={migratingAllPhotos || selectedPhotoIds.size === 0}
                title="Move base64 photos into storage for the listings you checked"
                className="flex items-center gap-2 px-4 py-2 bg-forest-600 text-white rounded-lg hover:bg-forest-700 transition disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {migratingAllPhotos ? (
                  <Loader2 size={18} className="animate-spin" />
                ) : (
                  <ImageIcon size={18} />
                )}
                {migratingAllPhotos
                  ? 'Moving photos…'
                  : selectedPhotoIds.size > 0
                    ? `Move photos for ${selectedPhotoIds.size} selected`
                    : 'Move photos for selected'}
              </button>
              <button
                type="button"
                onClick={handleMigrateAllPhotos}
                disabled={migratingAllPhotos}
                title="Move every listing's base64 photos into Supabase Storage so galleries can show them"
                className="flex items-center gap-2 px-4 py-2 border border-sky-200 bg-sky-50 text-sky-800 rounded-lg hover:bg-sky-100 transition disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {migratingAllPhotos ? 'Moving photos…' : 'Move all photos'}
              </button>
              <button
                onClick={() => void reloadProperties({ silent: true })}
                disabled={loadingProperties || isFetchingPage}
                title="Refresh listings"
                className="flex items-center gap-2 px-3 py-2 border border-gray-300 bg-white text-gray-700 rounded-lg hover:bg-gray-50 transition text-sm font-medium disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <RefreshCw size={16} className={isFetchingPage ? 'animate-spin' : ''} />
                Refresh
              </button>
              <button
                onClick={handleSyncAllCoordinates}
                disabled={syncing}
                className="flex items-center gap-2 px-4 py-2 bg-forest-600 text-white rounded-lg hover:bg-forest-700 transition disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {syncing ? <Loader2 size={18} className="animate-spin" /> : <Wand2 size={18} />}
                Sync All Coordinates
              </button>
            </div>
          </AdminHorizontalSlider>
        </div>

        {/* Search and Filters */}
        <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-4 mb-6">
          <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
            <div className="md:col-span-2">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
                <input
                  type="text"
                  placeholder="Search listings..."
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="pl-10 pr-4 py-2 w-full border border-gray-300 rounded-lg focus:ring-2 focus:ring-forest-500 focus:border-transparent"
                />
              </div>
            </div>
            <div>
              <input
                type="text"
                placeholder="City"
                value={filters.city}
                onChange={(e) => setFilters({ ...filters, city: e.target.value })}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-forest-500 focus:border-transparent"
              />
            </div>
            <div>
              <input
                type="number"
                placeholder="Min Price"
                value={filters.minPrice}
                onChange={(e) => setFilters({ ...filters, minPrice: e.target.value })}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-forest-500 focus:border-transparent"
              />
            </div>
            <div>
              <select
                value={filters.status}
                onChange={(e) => {
                  setFilters({ ...filters, status: e.target.value });
                  setCurrentPage(1);
                }}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-forest-500 focus:border-transparent"
              >
                <option value="all">All Status</option>
                <option value="pending_approval">⏳ Pending Approval</option>
                <option value="active">Active</option>
                <option value="draft">Draft</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
          </div>
        </div>

        <div className="bg-white rounded-lg shadow-sm border border-gray-200 px-4 py-3 mb-6 flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
            <input
              type="checkbox"
              checked={allVisibleSelected}
              disabled={filteredProperties.length === 0}
              onChange={toggleSelectAllVisible}
              ref={(el) => {
                if (el) el.indeterminate = someVisibleSelected && !allVisibleSelected;
              }}
              className="h-4 w-4 rounded border-gray-300 text-sky-600 focus:ring-sky-500"
            />
            Select all on page ({filteredProperties.length})
          </label>
          <div className="flex items-center gap-3 text-sm">
            {totalListings > 0 && (
              <span className="text-gray-500 font-medium">
                {totalListings} total in database
              </span>
            )}
            <span className="text-gray-600">
              {selectedPhotoIds.size} listing{selectedPhotoIds.size === 1 ? '' : 's'} selected
            </span>
            {selectedPhotoIds.size > 0 && (
              <button
                type="button"
                onClick={() => setSelectedPhotoIds(new Set())}
                className="text-sky-700 hover:text-sky-900 font-medium"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-col xl:flex-row gap-6 items-start w-full">
          <div className={`flex flex-col gap-6 ${selectedProperty ? 'xl:flex-1 min-w-0' : 'w-full'}`}>
            {/* Properties Grid */}
            <div className={`grid grid-cols-1 md:grid-cols-2 gap-6 ${selectedProperty ? 'w-full' : 'w-full lg:grid-cols-3'}`}>
          {loadError ? (
            <div
              className="col-span-full rounded-lg border border-red-200 bg-red-50 p-6 text-center"
              role="alert"
            >
              <XCircle className="w-12 h-12 text-red-500 mx-auto mb-3" aria-hidden />
              <p className="font-semibold text-red-900">Could not load properties</p>
              <p className="mt-2 text-sm text-red-700 break-words">{loadError}</p>
              <button
                type="button"
                onClick={() => void reloadProperties({ silent: true })}
                className="mt-4 px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 transition"
              >
                Try again
              </button>
            </div>
          ) : filteredProperties.length === 0 ? (
            <div className="col-span-full text-center py-12">
              <Home className="w-16 h-16 text-gray-400 mx-auto mb-4" />
              <p className="text-gray-500">No listings found</p>
            </div>
          ) : (
            filteredProperties.map((property) => (
              <div
                key={property.id}
                className={`bg-white rounded-lg shadow-sm border overflow-hidden hover:shadow-md transition cursor-pointer ${
                  selectedProperty?.id === property.id
                    ? 'border-forest-500 ring-2 ring-forest-200'
                    : selectedPhotoIds.has(property.id)
                      ? 'border-sky-400 ring-2 ring-sky-100'
                      : 'border-gray-200'
                }`}
                onClick={() => openPropertyManagement(property)}
              >
                {/* Image */}
                <div className="relative h-48 bg-gray-200">
                  <div
                    className="absolute top-2 left-2 z-10"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <input
                      type="checkbox"
                      checked={selectedPhotoIds.has(property.id)}
                      onChange={() => togglePhotoSelection(property.id)}
                      aria-label={`Select ${property.name || property.title || 'listing'} to move photos`}
                      className="h-5 w-5 rounded border-gray-300 text-sky-600 focus:ring-sky-500 bg-white shadow"
                    />
                  </div>
                  {(() => {
                    const coverSrc = propertyCoverSrc(property);
                    return coverSrc ? (
                      <img
                        src={coverSrc}
                        alt={property.name}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <Home className="w-12 h-12 text-gray-400" />
                      </div>
                    );
                  })()}
                  <div className="absolute top-2 right-2">
                    <span
                      className={`px-2 py-1 text-xs rounded-full flex items-center gap-1 ${property.status === 'active'
                          ? 'bg-green-100 text-green-800'
                          : property.status === 'pending_approval'
                            ? 'bg-amber-100 text-amber-800'
                            : property.status === 'draft'
                              ? 'bg-yellow-100 text-yellow-800'
                              : 'bg-gray-100 text-gray-800'
                        }`}
                    >
                      {property.status === 'pending_approval' && <Clock className="w-3 h-3" />}
                      {property.status === 'pending_approval' ? 'Pending Approval' : property.status}
                    </span>
                  </div>
                </div>

                {/* Content */}
                <div className="p-4">
                  <h3 className="font-semibold text-gray-900 mb-1 truncate">{property.name || property.title}</h3>
                  <div className="flex items-center text-sm text-gray-500 mb-2">
                    <MapPin className="w-4 h-4 mr-1" />
                    <span className="truncate">{property.location}</span>
                  </div>

                  {/* Property Details */}
                  <div className="flex items-center gap-4 text-sm text-gray-600 mb-3">
                    {property.bedrooms && <span>🛏️ {property.bedrooms} beds</span>}
                    {property.bathrooms && <span>🚿 {property.bathrooms} baths</span>}
                    {property.guests && <span>👥 {property.guests} guests</span>}
                  </div>

                  {/* Rating and Price */}
                  <div className="flex items-center justify-between mb-3">
                    {property.rating && (
                      <div className="flex items-center">
                        <Star className="w-4 h-4 text-yellow-400 fill-current" />
                        <span className="ml-1 text-sm text-gray-600">{property.rating.toFixed(1)}</span>
                      </div>
                    )}
                    <div className="text-lg font-bold text-gray-900">
                      ${property.price}
                      <span className="text-sm font-normal text-gray-500">/night</span>
                    </div>
                  </div>

                  {/* Host Info */}
                  {property.host_name && (
                    <div className="text-xs text-gray-500 mb-3">
                      Host: {property.host_name} ({property.host_email})
                    </div>
                  )}

                  {/* Reviews */}
                  <div className="mb-3">
                    <div className="text-sm text-gray-600 flex items-center gap-1">
                      <Star className="w-4 h-4 text-yellow-400 fill-current" />
                      {property.rating ? property.rating.toFixed(1) : 'No rating yet'}
                    </div>
                  </div>

                  {/* Approval Actions for Pending Properties */}
                  {property.status === 'pending_approval' && (
                    <div
                      className="flex items-center gap-2 pt-3 border-t border-gray-200 mb-3"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        onClick={() => handleApproveProperty(property.id)}
                        disabled={approvingId === property.id}
                        className="flex-1 px-3 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 transition text-sm flex items-center justify-center gap-1 disabled:opacity-50"
                      >
                        {approvingId === property.id ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <CheckCircle className="w-4 h-4" />
                        )}
                        Approve
                      </button>
                      <button
                        onClick={() => handleRejectProperty(property.id)}
                        disabled={approvingId === property.id}
                        className="flex-1 px-3 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 transition text-sm flex items-center justify-center gap-1 disabled:opacity-50"
                      >
                        <XCircle className="w-4 h-4" />
                        Reject
                      </button>
                    </div>
                  )}

                  {/* Actions */}
                  <div
                    className={`flex flex-col gap-2 ${property.status !== 'pending_approval' ? 'pt-3 border-t border-gray-200' : ''}`}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => openPropertyManagement(property)}
                      className={`w-full px-3 py-2 rounded-lg transition text-sm flex items-center justify-center gap-1 ${
                        selectedProperty?.id === property.id
                          ? 'bg-forest-100 text-forest-800 border border-forest-300'
                          : 'bg-forest-600 text-white hover:bg-forest-700'
                      }`}
                    >
                      <PanelRight className="w-4 h-4" />
                      {selectedProperty?.id === property.id ? 'Selected' : 'Manage'}
                    </button>
                    <div className="flex gap-2">
                      <Link
                        href={`/listings/${property.id}`}
                        target="_blank"
                        className="flex-1 px-3 py-2 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 transition text-sm text-center flex items-center justify-center gap-1"
                      >
                        <Eye className="w-4 h-4" />
                        View
                      </Link>
                      <button
                        type="button"
                        onClick={() => openPropertyManagement(property)}
                        disabled={deletingId === property.id}
                        className="flex-1 px-3 py-2 bg-forest-600 text-white rounded-lg hover:bg-forest-700 transition text-sm flex items-center justify-center gap-1 disabled:opacity-50"
                      >
                        <Edit className="w-4 h-4" />
                        Edit
                      </button>
                    </div>
                    <div className="flex gap-2">
                      <Link
                        href={`/host/properties/${property.id}/edit`}
                        onClick={() => {
                          if (property.host_id) {
                            setImpersonatedHost(
                              property.host_id,
                              property.host_name || property.host_email || 'Host'
                            );
                          }
                        }}
                        className="flex-1 px-3 py-2 bg-forest-600 text-white rounded-lg hover:bg-forest-700 transition text-sm text-center flex items-center justify-center gap-1"
                      >
                        <Edit className="w-4 h-4" />
                        Full editor
                      </Link>
                      <button
                        type="button"
                        onClick={() => handleDeleteProperty(property)}
                        disabled={deletingId === property.id || approvingId === property.id}
                        className="flex-1 px-3 py-2 border border-red-200 bg-red-50 text-red-700 rounded-lg hover:bg-red-100 transition text-sm flex items-center justify-center gap-1 disabled:opacity-50"
                      >
                        {deletingId === property.id ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Trash2 className="w-4 h-4" />
                        )}
                        Delete
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Pagination Controls */}
        {totalListings > 0 && (
          <div className="bg-white rounded-lg shadow-sm border border-gray-200 px-4 py-3 flex flex-wrap items-center justify-between gap-4 mt-2">
            <div className="flex items-center gap-3 text-sm text-gray-700">
              <span>
                Showing <span className="font-semibold">{Math.min((currentPage - 1) * pageSize + 1, totalListings)}</span>–
                <span className="font-semibold">{Math.min(currentPage * pageSize, totalListings)}</span> of{' '}
                <span className="font-semibold">{totalListings}</span> listing{totalListings === 1 ? '' : 's'}
              </span>
              {isFetchingPage && <Loader2 className="w-4 h-4 animate-spin text-forest-600" />}
            </div>

            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1.5 text-sm text-gray-600 mr-2">
                <span>Per page:</span>
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setCurrentPage(1);
                  }}
                  className="border border-gray-300 rounded-md px-2 py-1 text-sm bg-white focus:ring-2 focus:ring-forest-500"
                >
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
              </div>

              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={currentPage <= 1 || isFetchingPage}
                className="p-1.5 border border-gray-300 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed transition flex items-center gap-1"
                aria-label="Previous page"
              >
                <ChevronLeft className="w-4 h-4" />
                <span className="hidden sm:inline">Prev</span>
              </button>

              <div className="flex items-center gap-1 px-1">
                {Array.from({ length: Math.ceil(totalListings / pageSize) }, (_, idx) => idx + 1)
                  .filter((p) => {
                    const totalPages = Math.ceil(totalListings / pageSize);
                    return p === 1 || p === totalPages || Math.abs(p - currentPage) <= 1;
                  })
                  .map((p, idx, arr) => {
                    const prev = arr[idx - 1];
                    return (
                      <span key={p} className="flex items-center">
                        {prev && p - prev > 1 && <span className="px-1 text-gray-400">…</span>}
                        <button
                          type="button"
                          onClick={() => setCurrentPage(p)}
                          disabled={isFetchingPage}
                          className={`w-8 h-8 rounded-lg text-sm font-medium transition ${
                            currentPage === p
                              ? 'bg-forest-600 text-white shadow-sm'
                              : 'text-gray-700 hover:bg-gray-100'
                          }`}
                        >
                          {p}
                        </button>
                      </span>
                    );
                  })}
              </div>

              <button
                type="button"
                onClick={() => setCurrentPage((p) => p + 1)}
                disabled={currentPage >= Math.ceil(totalListings / pageSize) || isFetchingPage}
                className="p-1.5 border border-gray-300 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed transition flex items-center gap-1"
                aria-label="Next page"
              >
                <span className="hidden sm:inline">Next</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {selectedProperty && (
          <aside className="w-full xl:w-[380px] shrink-0 xl:sticky xl:top-6 bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200 bg-gray-50">
              <div className="min-w-0">
                <h2 className="text-lg font-bold text-gray-900 truncate">
                  {selectedProperty.name || selectedProperty.title}
                </h2>
                <p className="text-xs text-gray-500 font-mono truncate">{selectedProperty.id}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedProperty(null)}
                className="p-2 rounded-lg text-gray-500 hover:bg-gray-200 shrink-0"
                aria-label="Close panel"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-6 max-h-[calc(100dvh-8rem)] short:max-h-[calc(100dvh-5rem)] overflow-y-auto overscroll-contain">
              {selectedProperty.status === 'pending_approval' && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => handleApproveProperty(selectedProperty.id)}
                    disabled={approvingId === selectedProperty.id}
                    className="flex-1 px-3 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 text-sm flex items-center justify-center gap-1 disabled:opacity-50"
                  >
                    {approvingId === selectedProperty.id ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <CheckCircle className="w-4 h-4" />
                    )}
                    Approve
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRejectProperty(selectedProperty.id)}
                    disabled={approvingId === selectedProperty.id}
                    className="flex-1 px-3 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 text-sm flex items-center justify-center gap-1 disabled:opacity-50"
                  >
                    <XCircle className="w-4 h-4" />
                    Reject
                  </button>
                </div>
              )}

              <div className="space-y-4">
                <h3 className="text-sm font-bold text-gray-900">Listing details</h3>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Name</label>
                  <input
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-gray-900 text-sm"
                    value={editForm.name}
                    onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Location</label>
                  <input
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-gray-900 text-sm"
                    value={editForm.location}
                    onChange={(e) => setEditForm((f) => ({ ...f, location: e.target.value }))}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1">Price / night</label>
                    <input
                      type="number"
                      min={0}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-gray-900 text-sm"
                      value={editForm.price}
                      onChange={(e) => setEditForm((f) => ({ ...f, price: e.target.value }))}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1">Status</label>
                    <select
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-gray-900 text-sm"
                      value={editForm.status}
                      onChange={(e) => setEditForm((f) => ({ ...f, status: e.target.value }))}
                    >
                      <option value="pending_approval">Pending approval</option>
                      <option value="active">Active</option>
                      <option value="draft">Draft</option>
                      <option value="inactive">Inactive</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Description</label>
                  <textarea
                    rows={3}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-gray-900 text-sm"
                    value={editForm.description}
                    onChange={(e) => setEditForm((f) => ({ ...f, description: e.target.value }))}
                  />
                </div>
                <button
                  type="button"
                  onClick={handleSaveQuickEdit}
                  disabled={savingQuickEdit || !editForm.name.trim()}
                  className="w-full px-4 py-2 bg-forest-600 text-white rounded-lg hover:bg-forest-700 disabled:opacity-50 text-sm font-semibold"
                >
                  {savingQuickEdit ? 'Saving…' : 'Save listing changes'}
                </button>
              </div>

              <div className="border-t border-gray-200 pt-5 space-y-2">
                <h3 className="text-sm font-bold text-gray-900">Photos</h3>
                <p className="text-xs text-gray-500">
                  Listing galleries only show photos stored as URLs. Use this when a listing shows a
                  placeholder or just its cover photo.
                </p>
                <button
                  type="button"
                  onClick={() => handleMigratePhotos(selectedProperty)}
                  disabled={migratingPhotos}
                  className="w-full px-4 py-2 bg-forest-600 text-white rounded-lg hover:bg-forest-700 disabled:opacity-50 text-sm font-semibold flex items-center justify-center gap-2"
                >
                  {migratingPhotos ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                  {migratingPhotos ? 'Moving photos…' : 'Move photos to storage'}
                </button>
              </div>

              <div className="border-t border-gray-200 pt-5">
                <AdminTeamReviewForm
                  propertyId={selectedProperty.id}
                  propertyName={selectedProperty.name || selectedProperty.title}
                  onSubmitted={async () => {
                    await reloadProperties({ silent: true });
                    const headers = await getHeadersForAdminFetch(session);
                    const res = await fetch(
                      `/api/admin/properties?propertyId=${encodeURIComponent(selectedProperty.id)}`,
                      { headers: { ...headers } }
                    );
                    const payload = await res.json().catch(() => ({}));
                    if (res.ok && payload.property) {
                      setSelectedProperty((prev) =>
                        prev ? { ...prev, rating: payload.property.rating } : null
                      );
                    }
                  }}
                />
              </div>

              <div className="flex flex-col gap-2 border-t border-gray-200 pt-5">
                <Link
                  href={`/listings/${selectedProperty.id}`}
                  target="_blank"
                  className="w-full px-3 py-2 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 text-sm text-center"
                >
                  View public listing
                </Link>
                <Link
                  href={`/admin/reviews?property=${selectedProperty.id}`}
                  className="w-full px-3 py-2 border border-forest-200 text-forest-700 rounded-lg hover:bg-forest-50 text-sm text-center"
                >
                  View all reviews
                </Link>
                <button
                  type="button"
                  onClick={() => handleDeleteProperty(selectedProperty)}
                  disabled={deletingId === selectedProperty.id}
                  className="w-full px-3 py-2 border border-red-200 bg-red-50 text-red-700 rounded-lg hover:bg-red-100 text-sm disabled:opacity-50"
                >
                  {deletingId === selectedProperty.id ? 'Deleting…' : 'Delete listing'}
                </button>
              </div>
            </div>
          </aside>
        )}
        </div>
      </div>
    </AdminLayout>
  );
}

