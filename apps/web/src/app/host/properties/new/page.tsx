'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { 
  ArrowLeft, 
  Upload, 
  X, 
  Plus, 
  Trash2, 
  Home, 
  Building2, 
  Warehouse, 
  Hotel, 
  Ship, 
  TreePine, 
  Caravan, 
  Castle,
  Users,
  User,
  UserCheck,
  HelpCircle,
  CheckCircle2,
  ChevronRight,
  Sparkles,
  FileSpreadsheet
} from 'lucide-react';
import toast from 'react-hot-toast';
import { createClient } from '@/lib/supabase/client';
import { getHeadersForAdminFetch } from '@/lib/supabase/adminSession';
import { isDataUrl, uploadPropertyImages } from '@/lib/propertyImageUpload';
import { isAdminUser } from '@/lib/auth/isAdmin';
import {
  getImpersonatedHostId,
  getImpersonationHostLabel,
  onImpersonationChanged,
} from '@/lib/adminHostImpersonation';
import { HostImpersonationBanner } from '@/components/host/HostImpersonationBanner';
import LocationPicker from '@/components/LocationPicker';
import ImageReorder from '@/components/properties/ImageReorder';
import { applyWatermark } from '@/lib/image-utils';
import { minNightsLabel, normalizeMinBookingNights } from '@/lib/minBookingNights';
import { toTravelerPrice } from '@/lib/platformPricing';
import { ConsumptionPolicyEditor } from '@/components/host/ConsumptionPolicyEditor';
import { CheckInOutPolicyEditor } from '@/components/host/CheckInOutPolicyEditor';
import {
  EMPTY_CHECK_IN_OUT_POLICY,
  policyToDbColumns,
  validateCheckInOutPolicy,
  type CheckInOutPolicy,
} from '@/lib/checkInOutPolicy';
import { CancellationSafetyEditor } from '@/components/host/CancellationSafetyEditor';
import {
  cancellationSafetyToDbColumns,
  DEFAULT_SAFETY_FLAGS,
  type CancellationPolicyId,
  type SafetyFlags,
} from '@/lib/cancellationPolicy';
import { propertyHasBalcony, setBalconyAmenity } from '@/lib/propertyAmenities';
import {
  buildingWellnessLockMessage,
  matchLockedBuilding,
} from '@/lib/buildingWellnessLock';
import { PropertyAmenitiesPicker } from '@/components/host/PropertyAmenitiesPicker';
import {
  ALL_CATALOG_AMENITIES,
  DEFAULT_ONBOARDING_AMENITIES,
} from '@/lib/propertyAmenityCatalog';
import { writeHostPropertiesCache } from '@/lib/hostPropertiesLocalCache';
import {
  cannabisShortLabel,
} from '@/lib/consumptionPolicy';
import {
  isHostPayoutDetailsComplete,
  listingPublishBlockers,
  PAYOUT_DETAILS_MISSING,
  publishBlockedMessage,
} from '@/lib/listingPublishGate';

interface Room {
  id: string;
  name: string;
  price: number;
  guests: number;
  images: File[];
  imagePreviewUrls: string[];
}

function isSupabaseConfigured(): boolean {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return Boolean(
    supabaseUrl &&
      supabaseUrl !== '' &&
      supabaseUrl !== 'https://placeholder.supabase.co' &&
      supabaseKey &&
      supabaseKey !== '' &&
      supabaseKey !== 'placeholder-key'
  );
}

function upsertHostPropertyCache(userId: string, property: Record<string, unknown>) {
  let parsed: Record<string, unknown>[] = [];
  try {
    const saved = localStorage.getItem(`properties_${userId}`);
    parsed = saved ? JSON.parse(saved) : [];
    if (!Array.isArray(parsed)) parsed = [];
  } catch {
    parsed = [];
  }
  const idx = parsed.findIndex(
    (p) => p && typeof p === 'object' && (p as { id?: string }).id === property.id
  );
  if (idx >= 0) parsed[idx] = { ...parsed[idx], ...property };
  else parsed.unshift(property);
  writeHostPropertiesCache(userId, parsed);
}

// Property type options with icons - synced with traveler filters
const PROPERTY_TYPES = [
  { id: 'house', label: 'Entire House', icon: Home },
  { id: 'apartment', label: 'Apartment', icon: Building2 },
  { id: 'condo', label: 'Condo', icon: Building2 },
  { id: 'private_room', label: 'Private Room', icon: User },
];

// Guest access types
const GUEST_ACCESS_TYPES = [
  { 
    id: 'entire', 
    label: 'An entire place', 
    description: 'Guests have the whole place to themselves.',
    icon: Home 
  },
  { 
    id: 'private', 
    label: 'A private room', 
    description: 'Guests sleep in a private room but some areas may be shared with you or others.',
    icon: User 
  },
  { 
    id: 'shared', 
    label: 'A shared room', 
    description: 'Guests sleep in a room or common area that may be shared with you or others.',
    icon: Users 
  },
];

export default function NewPropertyPage() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const [currentStep, setCurrentStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [savedPropertyId, setSavedPropertyId] = useState<string | null>(null);
  
  // Form state
  const [formData, setFormData] = useState({
    propertyType: '',
    guestAccessType: '',
    name: '',
    description: '',
    location: '',
    bedrooms: 1,
    bathrooms: 1,
    beds: null as number | null,
    guests: 2,
    price: 100,
    wellnessFriendly: false,
    wellnessConsumptionIndoorAllowed: false,
    wellnessConsumptionOutdoorAllowed: false,
    allowExtraGuests: false,
    extraGuestPrice: 50,
    cleaningFee: 0,
    refundableDeposit: 0,
    minBookingNights: null as number | null,
    checkInOut: { ...EMPTY_CHECK_IN_OUT_POLICY } as CheckInOutPolicy,
    cancellationPolicy: 'flexible' as CancellationPolicyId,
    partiesAllowed: false,
    safety: { ...DEFAULT_SAFETY_FLAGS } as SafetyFlags,
    amenities: [...DEFAULT_ONBOARDING_AMENITIES] as string[],
    coordinates: undefined as { lat: number; lng: number } | undefined,
  });
  
  const [rooms, setRooms] = useState<Room[]>([
    { id: Date.now().toString(), name: 'Main Photos', price: 100, guests: 2, images: [], imagePreviewUrls: [] },
  ]);

  useEffect(() => {
    if (!loading && !user) {
      router.push('/login');
    }
  }, [user, loading, router]);

  useEffect(() => {
    if (!matchLockedBuilding({ name: formData.name, location: formData.location })) return;
    setFormData((prev) => {
      if (
        !prev.wellnessFriendly &&
        !prev.wellnessConsumptionIndoorAllowed &&
        !prev.wellnessConsumptionOutdoorAllowed &&
        !propertyHasBalcony(prev.amenities)
      ) {
        return prev;
      }
      return {
        ...prev,
        wellnessFriendly: false,
        wellnessConsumptionIndoorAllowed: false,
        wellnessConsumptionOutdoorAllowed: false,
        amenities: setBalconyAmenity(prev.amenities, false),
      };
    });
  }, [formData.name, formData.location]);

  // Admins in host support mode create the listing on the host's account, not their own.
  const [targetHost, setTargetHost] = useState<{ id: string; label: string } | null>(null);

  useEffect(() => {
    if (!user || !isAdminUser(user)) {
      setTargetHost(null);
      return;
    }
    const sync = () => {
      const id = getImpersonatedHostId();
      setTargetHost(id ? { id, label: getImpersonationHostLabel() || id } : null);
    };
    sync();
    return onImpersonationChanged(sync);
  }, [user?.id]);

  // Step definitions
  const steps = [
    { id: 'welcome', title: 'Get Started' },
    { id: 'property-type', title: 'Property Type' },
    { id: 'guest-access', title: 'Guest Access' },
    { id: 'location', title: 'Location' },
    { id: 'basics', title: 'Basic Details' },
    { id: 'amenities', title: 'Amenities' },
    { id: 'photos', title: 'Photos' },
    { id: 'pricing', title: 'Pricing' },
    { id: 'review', title: 'Review' },
  ];

  const getStepBlockers = (): string[] => {
    switch (currentStep) {
      case 1:
        return formData.propertyType ? [] : ['Select a property type'];
      case 2:
        return formData.guestAccessType ? [] : ['Select how guests will access your place'];
      case 3:
        if (!formData.location) return ['Enter a location'];
        if (!formData.coordinates) return ['Pick a location on the map'];
        return [];
      case 4: {
        const blockers: string[] = [];
        if (!formData.name.trim()) blockers.push('Enter a property name');
        if (formData.guests < 1) blockers.push('Set at least 1 guest');
        if (formData.bathrooms < 1) blockers.push('Set at least 1 bathroom');
        return blockers;
      }
      case 6:
        return rooms.some((r) => r.imagePreviewUrls.length > 0)
          ? []
          : ['Upload at least one photo'];
      case 7:
        return formData.price > 0 ? [] : ['Set a nightly price greater than $0'];
      default:
        return [];
    }
  };

  const canProceed = () => getStepBlockers().length === 0;

  const nextStep = () => {
    const blockers = getStepBlockers();
    if (blockers.length > 0) {
      toast.error(blockers[0]);
      if (currentStep === 4 && !formData.name.trim()) {
        document.getElementById('property-name')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        document.getElementById('property-name')?.focus();
      }
      return;
    }
    if (currentStep < steps.length - 1) {
      setCurrentStep(currentStep + 1);
    }
  };

  const prevStep = () => {
    if (currentStep > 0) {
      setCurrentStep(currentStep - 1);
    }
  };

  const addPhotosToRoom = async (roomId: string, files: File[]) => {
    const imageFiles = files.filter((file) => file.type.startsWith('image/'));
    if (!imageFiles.length) return;

    const room = rooms.find((r) => r.id === roomId);
    if (!room) return;

    toast.loading('Processing images...', { id: 'image-toast' });

    try {
      const watermarkedPreviews: string[] = [];

      for (const file of imageFiles) {
        const watermarkedUrl = await applyWatermark(file);
        watermarkedPreviews.push(watermarkedUrl);
      }

      const newPreviews = [...room.imagePreviewUrls, ...watermarkedPreviews];

      setRooms(
        rooms.map((r) =>
          r.id === roomId ? { ...r, imagePreviewUrls: newPreviews } : r
        )
      );

      toast.success('Images added!', { id: 'image-toast' });
    } catch (error) {
      console.error('Error processing images:', error);
      toast.error('Failed to process some images.', { id: 'image-toast' });
    }
  };

  const handleImageUpload = async (roomId: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    await addPhotosToRoom(roomId, files);
  };

  const removeImage = (roomId: string, index: number) => {
    setRooms(
      rooms.map((r) => {
        if (r.id === roomId) {
          return {
            ...r,
            images: r.images.filter((_, i) => i !== index),
            imagePreviewUrls: r.imagePreviewUrls.filter((_, i) => i !== index),
          };
        }
        return r;
      })
    );
  };

  const reorderImages = (roomId: string, newImageUrls: string[]) => {
    setRooms(
      rooms.map((r) => {
        if (r.id === roomId) {
          return {
            ...r,
            imagePreviewUrls: newImageUrls,
          };
        }
        return r;
      })
    );
  };

  const persistListing = async (status: 'draft' | 'active'): Promise<string> => {
    if (!user) {
      throw new Error('You must be logged in to create properties');
    }

    const supabase = createClient();
    const configured = isSupabaseConfigured();

    let supabaseUser = null;
    if (configured) {
      const maxRetries = 5;
      for (let attempt = 0; attempt < maxRetries; attempt++) {
        const {
          data: { user: userData },
        } = await supabase.auth.getUser();
        if (userData) {
          supabaseUser = userData;
          break;
        }
        if (attempt < maxRetries - 1) {
          await new Promise((resolve) => setTimeout(resolve, 400));
        }
      }
    }

    const signedInUserId = (supabaseUser?.id || user.id) as string;
    const userId = targetHost?.id || signedInUserId;

    if (configured && !supabaseUser) {
      throw new Error('Still signing you in. Wait a moment, then try again.');
    }

    const hostApiHeaders = async (): Promise<Record<string, string>> => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session?.access_token || ''}`,
      };
      if (targetHost?.id && targetHost.id !== signedInUserId) {
        headers['x-impersonate-host-id'] = targetHost.id;
      }
      return headers;
    };

    const allImageUrls: string[] = [];
    for (const room of rooms) {
      allImageUrls.push(...room.imagePreviewUrls);
    }
    const remoteImageUrls = allImageUrls.filter((u) => !isDataUrl(u));

    const propertyId = savedPropertyId || `${userId}_${Date.now()}`;
    const propertyTypeLabel =
      PROPERTY_TYPES.find((t) => t.id === formData.propertyType)?.label || formData.propertyType;
    const accessTypeLabel =
      GUEST_ACCESS_TYPES.find((t) => t.id === formData.guestAccessType)?.label ||
      formData.guestAccessType;
    const displayName = formData.name.trim() || formData.location.trim() || 'Untitled listing';

    const propertyData = {
      id: propertyId,
      host_id: userId,
      name: displayName,
      title: displayName,
      description: formData.description,
      location: formData.location,
      price: formData.price,
      images: remoteImageUrls,
      amenities: formData.amenities,
      bedrooms: formData.bedrooms,
      bathrooms: formData.bathrooms,
      beds: formData.beds != null && formData.beds >= 1 ? formData.beds : null,
      guests: formData.guests,
      status: status === 'active' ? 'draft' : status,
      type: propertyTypeLabel,
      guest_access_type: accessTypeLabel,
      wellness_friendly:
        formData.wellnessFriendly ||
        formData.wellnessConsumptionIndoorAllowed ||
        formData.wellnessConsumptionOutdoorAllowed,
      wellness_consumption_indoor_allowed: formData.wellnessConsumptionIndoorAllowed,
      wellness_consumption_outdoor_allowed: formData.wellnessConsumptionOutdoorAllowed,
      smoking_inside_allowed: false,
      smoking_outside_allowed: false,
      smoke_friendly: false,
      allow_extra_guests: formData.allowExtraGuests,
      extra_guest_price: formData.extraGuestPrice,
      cleaning_fee: formData.cleaningFee,
      refundable_deposit: formData.refundableDeposit,
      min_booking_nights: normalizeMinBookingNights(formData.minBookingNights),
      ...policyToDbColumns(formData.checkInOut),
      ...cancellationSafetyToDbColumns({
        cancellationPolicy: formData.cancellationPolicy,
        partiesAllowed: formData.partiesAllowed,
        safety: formData.safety,
      }),
      latitude: formData.coordinates?.lat,
      longitude: formData.coordinates?.lng,
      google_maps_url: formData.coordinates
        ? `https://www.google.com/maps/search/?api=1&query=${formData.coordinates.lat},${formData.coordinates.lng}`
        : null,
      updated_at: new Date().toISOString(),
    };

    const cacheRecord: Record<string, unknown> = {
      ...propertyData,
      cleaningFee: formData.cleaningFee,
      minBookingNights: normalizeMinBookingNights(formData.minBookingNights),
      wellnessFriendly: formData.wellnessFriendly,
      wellnessConsumptionIndoorAllowed: formData.wellnessConsumptionIndoorAllowed,
      wellnessConsumptionOutdoorAllowed: formData.wellnessConsumptionOutdoorAllowed,
      smokingInsideAllowed: false,
      smokingOutsideAllowed: false,
      smokeFriendly: false,
    };

    const attachEmbeddedPhotos = async (id: string): Promise<string[]> => {
      if (!allImageUrls.some(isDataUrl)) return remoteImageUrls;

      const toastId = toast.loading('Uploading photos…');
      const upload = await uploadPropertyImages(id, allImageUrls, (done, total) => {
        toast.loading(`Uploading photos… ${done}/${total}`, { id: toastId });
      });
      const stored = upload.urls.filter((u) => !isDataUrl(u));

      if (stored.length > 0) {
        const patch = await fetch(`/api/host/properties/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ images: stored, notifyHost: false }),
        });
        if (!patch.ok) {
          const patchError = await patch.json().catch(() => ({}));
          toast.error(patchError.error || 'Listing saved, but photos could not be attached.', {
            id: toastId,
          });
        } else if (upload.error) {
          toast.error(`Some photos failed to upload: ${upload.error}`, { id: toastId });
        } else {
          toast.success('Photos uploaded.', { id: toastId });
        }
        return stored;
      }

      toast.error(upload.error || 'Photos could not be uploaded.', { id: toastId });
      return remoteImageUrls;
    };

    if (!configured) {
      upsertHostPropertyCache(userId, cacheRecord);
      setSavedPropertyId(propertyId);
      return propertyId;
    }

    let listingId = propertyId;

    if (targetHost) {
      const headers = await getHeadersForAdminFetch();
      if (!headers.Authorization) {
        throw new Error('Your admin session expired — please sign in again.');
      }

      if (savedPropertyId) {
        const patch = await fetch(`/api/host/properties/${encodeURIComponent(listingId)}`, {
          method: 'PATCH',
          headers: { ...headers, 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ ...propertyData, notifyHost: false }),
        });
        const patchError = await patch.json().catch(() => ({}));
        if (!patch.ok) {
          throw new Error(patchError.error || 'Failed to update the listing for this host');
        }
      } else {
        const response = await fetch('/api/admin/properties', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            hostId: targetHost.id,
            property: { ...propertyData, images: remoteImageUrls },
          }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(data.error || 'Failed to create the listing for this host');
        }
        listingId = data.propertyId || propertyId;
      }
    } else if (savedPropertyId) {
      const updatePayload = { ...propertyData, notifyHost: false };
      delete (updatePayload as { id?: string }).id;
      delete (updatePayload as { host_id?: string }).host_id;
      const patch = await fetch(`/api/host/properties/${encodeURIComponent(listingId)}`, {
        method: 'PATCH',
        headers: await hostApiHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify(updatePayload),
      });
      const patchError = await patch.json().catch(() => ({}));
      if (!patch.ok) {
        const dbUpdate = { ...updatePayload };
        delete (dbUpdate as { notifyHost?: boolean }).notifyHost;
        const { error: updateError } = await supabase
          .from('properties')
          .update(dbUpdate)
          .eq('id', listingId)
          .eq('host_id', userId);
        if (updateError) {
          throw new Error(patchError.error || updateError.message || 'Failed to update your draft');
        }
      }
    } else {
      const create = await fetch('/api/host/properties', {
        method: 'POST',
        headers: await hostApiHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify({ property: propertyData }),
      });
      const created = await create.json().catch(() => ({}));
      if (create.ok) {
        listingId = created.propertyId || propertyId;
      } else {
        const { error: insertError } = await supabase.from('properties').insert(propertyData);
        if (insertError) {
          throw new Error(created.error || insertError.message || 'Failed to save your draft');
        }
      }
    }

    const finalImages = await attachEmbeddedPhotos(listingId);

    if (status === 'active') {
      const publishHeaders = targetHost
        ? { ...(await getHeadersForAdminFetch()), 'Content-Type': 'application/json' }
        : await hostApiHeaders();
      const publish = await fetch(`/api/host/properties/${encodeURIComponent(listingId)}`, {
        method: 'PATCH',
        headers: publishHeaders,
        credentials: 'same-origin',
        body: JSON.stringify({
          status: 'active',
          images: finalImages,
          latitude: formData.coordinates?.lat,
          longitude: formData.coordinates?.lng,
          price: formData.price,
          location: formData.location,
          ...policyToDbColumns(formData.checkInOut),
          wellness_friendly:
            formData.wellnessFriendly ||
            formData.wellnessConsumptionIndoorAllowed ||
            formData.wellnessConsumptionOutdoorAllowed,
          wellness_consumption_indoor_allowed: formData.wellnessConsumptionIndoorAllowed,
          wellness_consumption_outdoor_allowed: formData.wellnessConsumptionOutdoorAllowed,
          notifyHost: !targetHost,
        }),
      });
      if (!publish.ok) {
        const publishError = await publish.json().catch(() => ({}));
        throw new Error(
          publishError.error ||
            'Saved as a draft. Finish the missing publish items, then try again.'
        );
      }
    }

    if (status === 'active' && !targetHost) {
      try {
        await supabase.from('notifications').insert({
          user_id: supabaseUser!.id,
          type: 'property_submitted',
          title: 'Listing published',
          message: `Your property "${displayName}" is saved and live. Manage it from your dashboard anytime.`,
          related_property_id: listingId,
        });
      } catch (e) {
        console.warn('Could not create notification:', e);
      }

      try {
        await fetch(`/api/host/properties/${listingId}/invalidate-cache`, { method: 'POST' });
      } catch {
        /* non-blocking */
      }

      try {
        await fetch(`/api/host/properties/${listingId}/notify-saved`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ action: savedPropertyId ? 'updated' : 'created' }),
        });
      } catch {
        /* non-blocking */
      }
    } else {
      try {
        await fetch(`/api/host/properties/${listingId}/invalidate-cache`, { method: 'POST' });
      } catch {
        /* non-blocking */
      }
    }

    upsertHostPropertyCache(userId, { ...cacheRecord, id: listingId, images: finalImages });
    setSavedPropertyId(listingId);
    return listingId;
  };

  const handleSaveAndExit = async () => {
    if (saving || savingDraft) return;
    setSavingDraft(true);
    try {
      await persistListing('draft');
      toast.success('Progress saved! Your draft is in My Properties.');
      router.push('/host/properties');
    } catch (error: unknown) {
      console.error('Error saving draft:', error);
      const message = error instanceof Error ? error.message : 'Failed to save draft. Please try again.';
      toast.error(message);
    } finally {
      setSavingDraft(false);
    }
  };

  const handleSubmit = async () => {
    setSaving(true);

    try {
      if (!user) {
        toast.error('You must be logged in to create properties');
        return;
      }

      if (!Number.isFinite(formData.bathrooms) || formData.bathrooms < 1) {
        toast.error('Please enter at least 1 bathroom');
        setSaving(false);
        return;
      }

      const checkInOutError = validateCheckInOutPolicy(formData.checkInOut);
      if (checkInOutError) {
        toast.error(checkInOutError);
        setSaving(false);
        return;
      }

      const publishBlockers = listingPublishBlockers({
        latitude: formData.coordinates?.lat,
        longitude: formData.coordinates?.lng,
        location: formData.location,
        price: formData.price,
        check_in_time: formData.checkInOut.checkInTime || '16:00',
        check_out_time: formData.checkInOut.checkOutTime || '11:00',
        images: rooms.flatMap((r) => r.imagePreviewUrls),
        wellness_friendly: formData.wellnessFriendly,
        wellness_consumption_indoor_allowed: formData.wellnessConsumptionIndoorAllowed,
        wellness_consumption_outdoor_allowed: formData.wellnessConsumptionOutdoorAllowed,
      });
      if (!isHostPayoutDetailsComplete(user.user_metadata?.payout_info)) {
        publishBlockers.push(PAYOUT_DETAILS_MISSING);
      }
      if (publishBlockers.length) {
        toast.error(publishBlockedMessage(publishBlockers));
        setSaving(false);
        return;
      }

      const listingId = await persistListing('active');

      if (targetHost) {
        toast.success(`Listing created for ${targetHost.label}.`, { duration: 5000 });
        router.push(`/admin/listings?property=${encodeURIComponent(listingId)}`);
        return;
      }

      toast.success('Property published! You can edit it anytime from your dashboard.', {
        duration: 5000,
      });
      router.push('/host/application-submitted');
    } catch (error: unknown) {
      console.error('Error creating property:', error);
      const message =
        error instanceof Error ? error.message : 'Failed to submit property. Please try again.';
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-950 flex items-center justify-center">
        <div className="text-white">Loading...</div>
      </div>
    );
  }

  // Welcome Screen (Step 0)
  const renderWelcome = () => (
    <div className="min-h-[80vh] flex flex-col items-center justify-center px-4">
      <div className="max-w-lg w-full">
        <h1 className="text-4xl md:text-5xl font-bold text-white mb-8 leading-tight">
          It's easy to get started on VibesBnB
        </h1>

        <div className="space-y-8 mb-12">
          <div className="flex gap-6">
            <div className="flex-shrink-0 w-8 text-2xl font-bold text-white">1</div>
            <div className="flex-1">
              <h3 className="text-xl font-semibold text-white mb-1">Tell us about your place</h3>
              <p className="text-gray-400">
                Share some basic info, such as where it is and how many guests can stay.
              </p>
            </div>
            <div className="w-20 h-20 flex-shrink-0 bg-gradient-to-br from-emerald-500/20 to-emerald-600/10 rounded-2xl flex items-center justify-center">
              <Home className="w-10 h-10 text-emerald-400" />
            </div>
          </div>

          <div className="flex gap-6">
            <div className="flex-shrink-0 w-8 text-2xl font-bold text-white">2</div>
            <div className="flex-1">
              <h3 className="text-xl font-semibold text-white mb-1">Make it stand out</h3>
              <p className="text-gray-400">
                Add 8 or more photos plus a title and description — we'll help you out.
              </p>
            </div>
            <div className="w-20 h-20 flex-shrink-0 bg-gradient-to-br from-purple-500/20 to-purple-600/10 rounded-2xl flex items-center justify-center">
              <Upload className="w-10 h-10 text-purple-400" />
            </div>
          </div>

          <div className="flex gap-6">
            <div className="flex-shrink-0 w-8 text-2xl font-bold text-white">3</div>
            <div className="flex-1">
              <h3 className="text-xl font-semibold text-white mb-1">Finish up and publish</h3>
              <p className="text-gray-400">
                Choose if you'd like to start with an experienced guest, set a starting price, and publish your listing.
              </p>
            </div>
            <div className="w-20 h-20 flex-shrink-0 bg-gradient-to-br from-blue-500/20 to-blue-600/10 rounded-2xl flex items-center justify-center">
              <CheckCircle2 className="w-10 h-10 text-blue-400" />
            </div>
          </div>
        </div>

        {/* Bulk Upload Option */}
        <div className="bg-[#EDE9FE] border border-[#6D28D9]/40 rounded-2xl p-6 mb-8 dark:bg-gray-900 dark:bg-gradient-to-r dark:from-purple-900/40 dark:to-blue-900/40 dark:border-purple-500/30">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 bg-[#DDD6FE] rounded-xl flex items-center justify-center flex-shrink-0 dark:bg-purple-500/20">
              <FileSpreadsheet className="text-[#5B21B6] dark:text-purple-400" size={24} />
            </div>
            <div className="flex-1">
              <h3 className="text-[#3B0764] font-semibold text-lg mb-1 dark:text-white">Have multiple properties?</h3>
              <p className="text-[#5B21B6] text-sm mb-4 dark:text-gray-400">
                Use our bulk upload feature to import multiple properties at once from a spreadsheet or external listing.
              </p>
              <Link
                href="/host/properties/bulk-import"
                className="inline-flex items-center gap-2 px-4 py-2 bg-purple-700 hover:bg-purple-800 text-[#FAF3EA] rounded-lg font-semibold text-sm transition dark:bg-purple-600 dark:hover:bg-purple-500 dark:text-white"
              >
                <Upload size={16} />
                Bulk Upload Properties
              </Link>
            </div>
          </div>
        </div>

        {/* Listing quality */}
        <div className="bg-[#D1FAE5] border border-[#166534]/35 rounded-xl p-4 mb-8 dark:bg-emerald-500/10 dark:border-emerald-500/25">
          <div className="flex items-center gap-3">
            <Sparkles className="text-[#166534] flex-shrink-0 dark:text-emerald-400" size={20} />
            <p className="text-[#14532D] text-sm dark:text-emerald-100/90">
              Add as many listings as you need. Complete the required fields, then publish from your dashboard whenever
              you are ready — no admin wait.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={nextStep}
          className="w-full py-4 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-bold text-lg transition flex items-center justify-center gap-2"
        >
          Get started
          <ChevronRight size={20} />
        </button>
        <p className="text-center text-sm text-gray-500 mt-4">
          Already started a listing?{' '}
          <Link href="/host/properties" className="text-emerald-400 hover:text-emerald-300 underline">
            Continue a draft from My Properties
          </Link>
        </p>
      </div>
    </div>
  );

  // Property Type Selection (Step 1)
  const renderPropertyType = () => (
    <div className="max-w-3xl mx-auto px-4">
      <div className="mb-8">
        <p className="text-gray-400 text-sm font-medium mb-2">Step 1</p>
        <h1 className="text-3xl md:text-4xl font-bold text-white mb-2">
          Tell us about your place
        </h1>
        <p className="text-gray-400">
          In this step, we'll ask you which type of property you have and if guests will book the entire place or just a room.
        </p>
      </div>

      <h2 className="text-xl font-semibold text-white mb-6">
        Which of these best describes your place?
      </h2>

      <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
        {PROPERTY_TYPES.map((type) => {
          const Icon = type.icon;
          const isSelected = formData.propertyType === type.id;
          return (
            <button
              key={type.id}
              type="button"
              onClick={() => setFormData({ ...formData, propertyType: type.id })}
              className={`p-4 rounded-xl border-2 transition-all text-left ${
                isSelected
                  ? 'border-white bg-white/10'
                  : 'border-gray-700 hover:border-gray-500'
              }`}
            >
              <Icon size={28} className={isSelected ? 'text-white' : 'text-gray-400'} />
              <p className={`mt-2 font-medium ${isSelected ? 'text-white' : 'text-gray-300'}`}>
                {type.label}
              </p>
            </button>
          );
        })}
      </div>
    </div>
  );

  // Guest Access Type (Step 2)
  const renderGuestAccess = () => (
    <div className="max-w-2xl mx-auto px-4">
      <div className="mb-8">
        <h1 className="text-3xl md:text-4xl font-bold text-white mb-4">
          What type of place will guests have?
        </h1>
      </div>

      <div className="space-y-4">
        {GUEST_ACCESS_TYPES.map((type) => {
          const Icon = type.icon;
          const isSelected = formData.guestAccessType === type.id;
          return (
            <button
              key={type.id}
              type="button"
              onClick={() => setFormData({ ...formData, guestAccessType: type.id })}
              className={`w-full p-6 rounded-xl border-2 transition-all text-left flex items-start gap-4 ${
                isSelected
                  ? 'border-white bg-white/10'
                  : 'border-gray-700 hover:border-gray-500'
              }`}
            >
              <div className="flex-1">
                <p className={`text-lg font-semibold ${isSelected ? 'text-white' : 'text-gray-200'}`}>
                  {type.label}
                </p>
                <p className="text-gray-400 text-sm mt-1">
                  {type.description}
                </p>
              </div>
              <Icon size={32} className={isSelected ? 'text-white' : 'text-gray-500'} />
            </button>
          );
        })}
      </div>
    </div>
  );

  // Location (Step 3)
  const renderLocation = () => (
    <div className="max-w-2xl mx-auto px-4">
      <div className="mb-8">
        <h1 className="text-3xl md:text-4xl font-bold text-white mb-4">
          Where's your place located?
        </h1>
        <p className="text-gray-400">
          Your address is only shared with guests after they've made a reservation.
        </p>
      </div>

      <LocationPicker
        location={formData.location}
        coordinates={formData.coordinates}
        onLocationChange={(location, coordinates) => {
          setFormData({
            ...formData,
            location,
            coordinates,
          });
        }}
        className="mb-4"
      />

      {formData.coordinates && (
        <div className="mt-4 p-4 bg-emerald-500/10 border border-emerald-500/30 rounded-xl">
          <div className="flex items-center gap-2 text-emerald-400">
            <CheckCircle2 size={20} />
            <span className="font-medium">Location confirmed</span>
          </div>
          <p className="text-gray-400 text-sm mt-1">{formData.location}</p>
        </div>
      )}
    </div>
  );

  // Basic Details (Step 4)
  const renderBasics = () => (
    <div className="max-w-2xl mx-auto px-4">
      <div className="mb-8">
        <h1 className="text-3xl md:text-4xl font-bold text-white mb-4">
          Share some basics about your place
        </h1>
        <p className="text-gray-400">
          You'll add more details later, like bed types and listing description.
        </p>
      </div>

      <div className="space-y-6">
        <div>
          <label className="block text-white font-medium mb-2">Property Name *</label>
          <input
            id="property-name"
            type="text"
            value={formData.name}
            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
            className={`w-full px-4 py-3 bg-gray-800 border rounded-xl focus:ring-2 focus:ring-emerald-500 focus:border-transparent text-white placeholder-gray-500 ${
              currentStep === 4 && !formData.name.trim()
                ? 'border-amber-500/60'
                : 'border-gray-700'
            }`}
            placeholder="Give your place a catchy name"
          />
          {currentStep === 4 && !formData.name.trim() && (
            <p className="text-amber-400 text-sm mt-1.5">Required to continue</p>
          )}
        </div>

        <div>
          <label className="block text-white font-medium mb-2">Description</label>
          <textarea
            value={formData.description}
            onChange={(e) => setFormData({ ...formData, description: e.target.value })}
            rows={4}
            className="w-full px-4 py-3 bg-gray-800 border border-gray-700 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:border-transparent text-white placeholder-gray-500"
            placeholder="Tell guests what makes your place special..."
          />
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
          <div>
            <label className="block text-gray-400 text-sm mb-2">Guests</label>
            <div className="flex items-center justify-between bg-gray-800 border border-gray-700 rounded-xl px-4 py-3">
              <button
                type="button"
                onClick={() => setFormData({ ...formData, guests: Math.max(1, formData.guests - 1) })}
                className="w-8 h-8 rounded-full border border-gray-600 text-white hover:bg-gray-700 flex items-center justify-center"
              >
                −
              </button>
              <span className="text-white font-medium">{formData.guests}</span>
              <button
                type="button"
                onClick={() => setFormData({ ...formData, guests: formData.guests + 1 })}
                className="w-8 h-8 rounded-full border border-gray-600 text-white hover:bg-gray-700 flex items-center justify-center"
              >
                +
              </button>
            </div>
          </div>

          <div>
            <label className="block text-gray-400 text-sm mb-2">Bedrooms</label>
            <div className="flex items-center justify-between bg-gray-800 border border-gray-700 rounded-xl px-4 py-3">
              <button
                type="button"
                onClick={() => setFormData({ ...formData, bedrooms: Math.max(0, formData.bedrooms - 1) })}
                className="w-8 h-8 rounded-full border border-gray-600 text-white hover:bg-gray-700 flex items-center justify-center"
              >
                −
              </button>
              <span className="text-white font-medium">{formData.bedrooms}</span>
              <button
                type="button"
                onClick={() => setFormData({ ...formData, bedrooms: formData.bedrooms + 1 })}
                className="w-8 h-8 rounded-full border border-gray-600 text-white hover:bg-gray-700 flex items-center justify-center"
              >
                +
              </button>
            </div>
          </div>

          <div>
            <label className="block text-gray-400 text-sm mb-2">
              Total beds <span className="text-gray-600">(optional)</span>
            </label>
            <div className="flex items-center justify-between bg-gray-800 border border-gray-700 rounded-xl px-4 py-3">
              <button
                type="button"
                onClick={() =>
                  setFormData({
                    ...formData,
                    beds:
                      formData.beds == null
                        ? null
                        : formData.beds <= 1
                          ? null
                          : formData.beds - 1,
                  })
                }
                className="w-8 h-8 rounded-full border border-gray-600 text-white hover:bg-gray-700 flex items-center justify-center"
              >
                −
              </button>
              <span className="text-white font-medium min-w-[2rem] text-center">
                {formData.beds == null ? '—' : formData.beds}
              </span>
              <button
                type="button"
                onClick={() =>
                  setFormData({
                    ...formData,
                    beds: formData.beds == null ? 1 : formData.beds + 1,
                  })
                }
                className="w-8 h-8 rounded-full border border-gray-600 text-white hover:bg-gray-700 flex items-center justify-center"
              >
                +
              </button>
            </div>
            <p className="text-xs text-gray-500 mt-1.5">Sofas, bunk beds, etc. Can differ from bedrooms.</p>
          </div>

          <div>
            <label className="block text-gray-400 text-sm mb-2">
              Bathrooms <span className="text-red-400">*</span>
            </label>
            <div className="flex items-center justify-between bg-gray-800 border border-gray-700 rounded-xl px-4 py-3">
              <button
                type="button"
                onClick={() => setFormData({ ...formData, bathrooms: Math.max(1, formData.bathrooms - 1) })}
                className="w-8 h-8 rounded-full border border-gray-600 text-white hover:bg-gray-700 flex items-center justify-center"
              >
                −
              </button>
              <span className="text-white font-medium">{formData.bathrooms}</span>
              <button
                type="button"
                onClick={() => setFormData({ ...formData, bathrooms: formData.bathrooms + 1 })}
                className="w-8 h-8 rounded-full border border-gray-600 text-white hover:bg-gray-700 flex items-center justify-center"
              >
                +
              </button>
            </div>
          </div>
        </div>

        {/* Property Features — optional */}
        <div className="pt-6 border-t border-gray-800 space-y-4">
          <div>
            <h3 className="text-white font-medium">Special Features</h3>
            <p className="text-sm text-gray-500 mt-1">Optional — adjust wellness settings or skip to continue.</p>
          </div>
          <button
            type="button"
            disabled={!!matchLockedBuilding({ name: formData.name, location: formData.location })}
            onClick={() =>
              setFormData((prev) => ({
                ...prev,
                wellnessFriendly: !prev.wellnessFriendly,
              }))
            }
            className={`w-full px-6 py-4 rounded-xl border transition-all duration-300 flex items-center justify-center gap-3 font-bold ${
              formData.wellnessFriendly
                ? 'bg-emerald-600 border-emerald-500 text-white'
                : 'bg-gray-800/50 border-gray-700 text-gray-400 hover:border-emerald-500/50'
            } ${matchLockedBuilding({ name: formData.name, location: formData.location }) ? 'opacity-50 cursor-not-allowed' : ''}`}
          >
            <span className="text-2xl">🧘</span>
            <span>Wellness-Friendly listing badge</span>
          </button>
          <ConsumptionPolicyEditor
            value={{
              cannabisInside: formData.wellnessConsumptionIndoorAllowed,
              cannabisOutside: formData.wellnessConsumptionOutdoorAllowed,
            }}
            hasBalcony={propertyHasBalcony(formData.amenities)}
            locked={!!matchLockedBuilding({ name: formData.name, location: formData.location })}
            lockMessage={
              matchLockedBuilding({ name: formData.name, location: formData.location })
                ? buildingWellnessLockMessage(
                    matchLockedBuilding({ name: formData.name, location: formData.location })!
                  )
                : undefined
            }
            onBalconyChange={(nextHasBalcony) => {
              setFormData((prev) => ({
                ...prev,
                amenities: setBalconyAmenity(prev.amenities, nextHasBalcony),
              }));
            }}
            onChange={(next) => {
              const cannabisOn = next.cannabisInside || next.cannabisOutside;
              setFormData((prev) => ({
                ...prev,
                wellnessConsumptionIndoorAllowed: next.cannabisInside,
                wellnessConsumptionOutdoorAllowed: next.cannabisOutside,
                wellnessFriendly: cannabisOn ? true : prev.wellnessFriendly,
              }));
            }}
          />
        </div>
      </div>
    </div>
  );

  // Amenities (Step 5)
  const renderAmenities = () => (
    <div className="max-w-6xl mx-auto px-4 pb-24">
      <div className="mb-8">
        <h1 className="text-3xl md:text-4xl font-bold text-white mb-4">
          Tell guests what your place has to offer
        </h1>
        <p className="text-gray-400">
          Choose from {ALL_CATALOG_AMENITIES.length} amenities across 12 categories — same options hosts use on Airbnb.
          Some common amenities have already been selected; change them to match what is actually at the property.
        </p>
      </div>

      <PropertyAmenitiesPicker
        selected={formData.amenities}
        onChange={(amenities) => setFormData({ ...formData, amenities })}
        compact
        onboardingHint
      />
    </div>
  );

  // Photos (Step 6)
  const renderPhotos = () => (
    <div className="max-w-3xl mx-auto px-4">
      <div className="mb-8">
        <h1 className="text-3xl md:text-4xl font-bold text-white mb-4">
          Add some photos of your place
        </h1>
        <p className="text-gray-400">
          You'll need at least 1 photo to get started. Drag to reorder — the first image will be your cover photo.
        </p>
      </div>

      <div className="space-y-6">
        {rooms.map((room, roomIndex) => (
          <div key={room.id} className="border border-gray-700 rounded-xl p-6 bg-gray-900/50">
            <label
              htmlFor={roomIndex === 0 ? 'property-photos-upload' : `property-photos-upload-${roomIndex}`}
              className="relative block border-2 border-dashed border-gray-600 rounded-xl p-8 text-center cursor-pointer hover:border-emerald-500 transition mb-6"
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                void addPhotosToRoom(room.id, Array.from(e.dataTransfer.files || []));
              }}
            >
              <Upload size={40} className="mx-auto text-gray-400 mb-3" aria-hidden />
              <p
                id={roomIndex === 0 ? 'property-photos-upload-label' : undefined}
                className="text-white font-medium mb-1"
              >
                Click to upload photos
              </p>
              <p className="text-gray-500 text-sm">or drag and drop</p>
              <input
                id={roomIndex === 0 ? 'property-photos-upload' : `property-photos-upload-${roomIndex}`}
                name="property-photos"
                type="file"
                accept="image/*,.jpg,.jpeg,.png,.webp,.heic"
                multiple
                aria-label="Upload listing photos"
                title="Upload listing photos"
                data-testid="property-photos-upload"
                onChange={(e) => handleImageUpload(room.id, e)}
                className="sr-only"
              />
            </label>

            {room.imagePreviewUrls.length > 0 && (
              <ImageReorder
                images={room.imagePreviewUrls}
                onReorder={(newImages) => reorderImages(room.id, newImages)}
                onRemove={(index) => removeImage(room.id, index)}
                roomName="Property"
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );

  // Pricing (Step 7)
  const renderPricing = () => (
    <div className="max-w-xl mx-auto px-4">
      <div className="mb-8">
        <h1 className="text-3xl md:text-4xl font-bold text-white mb-4">
          Now, set your price
        </h1>
        <p className="text-gray-400">
          You can change it anytime.
        </p>
      </div>

      <div className="bg-gray-800/50 border border-gray-700 rounded-2xl p-8 text-center">
        <div className="flex items-center justify-center gap-2 mb-4">
          <span className="text-5xl font-bold text-white">$</span>
          <input
            type="number"
            value={formData.price}
            onChange={(e) => setFormData({ ...formData, price: parseInt(e.target.value) || 0 })}
            className="w-32 text-5xl font-bold text-white bg-transparent border-none focus:outline-none text-center"
            min="0"
          />
        </div>
        <p className="text-gray-400">per night (your payout rate)</p>
        {formData.price > 0 && (
          <p className="text-gray-500 text-sm mt-3">
            Guests will see ${formData.price} / night on your listing. Platform fee, taxes, and fees are itemized at checkout.
          </p>
        )}
      </div>

      {/* Extra Guest Policy */}
      <div className="mt-8 p-6 bg-gray-900 border border-gray-800 rounded-xl">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-white font-medium">Allow extra guests?</h3>
            <p className="text-gray-400 text-sm">Charge extra for guests beyond base capacity</p>
          </div>
          <button
            type="button"
            onClick={() => setFormData({ ...formData, allowExtraGuests: !formData.allowExtraGuests })}
            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
              formData.allowExtraGuests ? 'bg-emerald-600' : 'bg-gray-700'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                formData.allowExtraGuests ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {formData.allowExtraGuests && (
          <div className="pt-4 border-t border-gray-800">
            <label className="block text-gray-400 text-sm mb-2">Price per extra guest</label>
            <div className="relative w-32">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">$</span>
              <input
                type="number"
                value={formData.extraGuestPrice}
                onChange={(e) => setFormData({ ...formData, extraGuestPrice: parseInt(e.target.value) || 0 })}
                className="w-full pl-8 pr-4 py-2 bg-gray-800 border border-gray-700 rounded-lg text-white"
                min="0"
              />
            </div>
          </div>
        )}
      </div>

      <div className="mt-8 p-6 bg-gray-900 border border-gray-800 rounded-xl">
        <h3 className="text-white font-medium mb-1">Cleaning fee</h3>
        <p className="text-gray-400 text-sm mb-4">
          One-time fee per stay (not per night). Guests see it at checkout. Use $0 if you do not charge for cleaning.
        </p>
        <div className="relative w-40">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">$</span>
          <input
            type="number"
            min="0"
            step="1"
            value={formData.cleaningFee}
            onChange={(e) =>
              setFormData({ ...formData, cleaningFee: Math.max(0, parseInt(e.target.value, 10) || 0) })
            }
            className="w-full pl-8 pr-4 py-2.5 bg-gray-800 border border-gray-700 rounded-lg text-white"
          />
        </div>
      </div>

      <div className="mt-8 p-6 bg-gray-900 border border-gray-800 rounded-xl">
        <h3 className="text-white font-medium mb-1">Refundable deposit (optional)</h3>
        <p className="text-gray-400 text-sm mb-4">
          Security deposit held for the stay and shown separately on the guest&apos;s reservation quote. Use $0 if
          not required.
        </p>
        <div className="relative w-40">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">$</span>
          <input
            type="number"
            min="0"
            step="1"
            value={formData.refundableDeposit}
            onChange={(e) =>
              setFormData({
                ...formData,
                refundableDeposit: Math.max(0, parseInt(e.target.value, 10) || 0),
              })
            }
            className="w-full pl-8 pr-4 py-2.5 bg-gray-800 border border-gray-700 rounded-lg text-white"
          />
        </div>
      </div>

      <div className="mt-8 p-6 bg-gray-900 border border-gray-800 rounded-xl">
        <h3 className="text-white font-medium mb-1">Minimum stay (optional)</h3>
        <p className="text-gray-400 text-sm mb-4">
          Require guests to book a minimum number of nights. Leave off if you have no minimum.
        </p>
        <label className="flex items-center gap-3 cursor-pointer mb-4">
          <input
            type="checkbox"
            checked={formData.minBookingNights != null}
            onChange={(e) =>
              setFormData({
                ...formData,
                minBookingNights: e.target.checked ? 2 : null,
              })
            }
            className="h-4 w-4 rounded border-gray-600 bg-gray-800 text-emerald-600 focus:ring-emerald-500"
          />
          <span className="text-gray-300 text-sm">Require a minimum number of nights</span>
        </label>
        {formData.minBookingNights != null && (
          <div className="max-w-xs">
            <label className="block text-gray-400 text-sm mb-2">Minimum nights</label>
            <input
              type="number"
              min={1}
              max={365}
              value={formData.minBookingNights}
              onChange={(e) => {
                const v = parseInt(e.target.value, 10);
                if (!Number.isFinite(v)) {
                  setFormData({ ...formData, minBookingNights: 1 });
                  return;
                }
                setFormData({
                  ...formData,
                  minBookingNights: Math.min(365, Math.max(1, v)),
                });
              }}
              className="w-full px-4 py-2.5 bg-gray-800 border border-gray-700 rounded-lg text-white"
            />
          </div>
        )}
      </div>

      <div className="mt-8 p-6 bg-gray-900 border border-gray-800 rounded-xl">
        <CheckInOutPolicyEditor
          value={formData.checkInOut}
          onChange={(checkInOut) => setFormData({ ...formData, checkInOut })}
        />
      </div>

      <div className="mt-8 p-6 bg-gray-900 border border-gray-800 rounded-xl">
        <CancellationSafetyEditor
          cancellationPolicy={formData.cancellationPolicy}
          partiesAllowed={formData.partiesAllowed}
          safety={formData.safety}
          onChange={(next) =>
            setFormData({
              ...formData,
              cancellationPolicy: next.cancellationPolicy,
              partiesAllowed: next.partiesAllowed,
              safety: next.safety,
            })
          }
        />
      </div>
    </div>
  );

  // Review (Step 8)
  const renderReview = () => {
    const propertyTypeLabel = PROPERTY_TYPES.find(t => t.id === formData.propertyType)?.label || formData.propertyType;
    const accessTypeLabel = GUEST_ACCESS_TYPES.find(t => t.id === formData.guestAccessType)?.label || formData.guestAccessType;
    const coverImage = rooms[0]?.imagePreviewUrls[0];

    return (
      <div className="max-w-2xl mx-auto px-4">
        <div className="mb-8">
          <h1 className="text-3xl md:text-4xl font-bold text-white mb-4">
            Review your listing
          </h1>
          <p className="text-gray-400">
            Here's what we'll show to guests. Make sure everything looks good.
          </p>
        </div>

        {targetHost && (
          <div className="mb-8 rounded-2xl border border-amber-500/40 bg-amber-950/40 px-4 py-3 text-sm text-amber-100">
            This listing will be created on{' '}
            <span className="font-semibold text-white">{targetHost.label}</span>'s account, not
            yours. Exit host support mode in the banner above to list under your own account.
          </div>
        )}

        {/* Preview Card */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl overflow-hidden mb-8">
          {coverImage && (
            <img src={coverImage} alt="Cover" className="w-full h-64 object-cover" />
          )}
          <div className="p-6">
            <div className="flex items-start justify-between mb-4">
              <div>
                <h2 className="text-2xl font-bold text-white">{formData.name || 'Untitled Property'}</h2>
                <p className="text-gray-400">{formData.location}</p>
              </div>
              <div className="text-right">
                <p className="text-2xl font-bold text-white">${formData.price}</p>
                <p className="text-gray-400 text-sm">per night (listed rate)</p>
                {formData.cleaningFee > 0 && (
                  <p className="text-emerald-400/90 text-sm mt-1">
                    + ${formData.cleaningFee} cleaning / stay
                  </p>
                )}
                {formData.refundableDeposit > 0 && (
                  <p className="text-amber-200/90 text-sm mt-1">
                    ${formData.refundableDeposit} refundable deposit
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap gap-4 text-gray-300 text-sm mb-4">
              <span>{propertyTypeLabel}</span>
              <span>•</span>
              <span>{accessTypeLabel}</span>
              <span>•</span>
              <span>{formData.guests} guests</span>
              <span>•</span>
              <span>{formData.bedrooms} bedrooms</span>
              {formData.beds != null && (
                <>
                  <span>•</span>
                  <span>{formData.beds} beds</span>
                </>
              )}
              <span>•</span>
              <span>{formData.bathrooms} bathrooms</span>
              {formData.minBookingNights != null && (
                <>
                  <span>•</span>
                  <span>{minNightsLabel(formData.minBookingNights)}</span>
                </>
              )}
            </div>

            <div className="flex flex-wrap gap-2 mb-4">
              <span className="px-3 py-1 bg-emerald-600/15 text-emerald-200 border border-emerald-500/30 rounded-full text-sm">
                {cannabisShortLabel({
                  inside: formData.wellnessConsumptionIndoorAllowed,
                  outside: formData.wellnessConsumptionOutdoorAllowed,
                })}
              </span>
            </div>

            {formData.amenities.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {formData.amenities.slice(0, 5).map((amenity) => (
                  <span key={amenity} className="px-3 py-1 bg-gray-800 text-gray-300 rounded-full text-sm">
                    {amenity}
                  </span>
                ))}
                {formData.amenities.length > 5 && (
                  <span className="px-3 py-1 text-gray-500 text-sm">
                    +{formData.amenities.length - 5} more
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Go live */}
        <div className="bg-emerald-500/10 border border-emerald-500/25 rounded-xl p-4 mb-6">
          <div className="flex items-start gap-3">
            <Sparkles className="text-emerald-400 flex-shrink-0 mt-0.5" size={20} />
            <div>
              <p className="text-emerald-100 font-medium">You can go live right away</p>
              <p className="text-emerald-100/75 text-sm mt-1">
                After saving, your listing is marked active. You can unpublish or edit anytime from your host dashboard.
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  };

  // Render current step content
  const renderStepContent = () => {
    switch (currentStep) {
      case 0: return renderWelcome();
      case 1: return renderPropertyType();
      case 2: return renderGuestAccess();
      case 3: return renderLocation();
      case 4: return renderBasics();
      case 5: return renderAmenities();
      case 6: return renderPhotos();
      case 7: return renderPricing();
      case 8: return renderReview();
      default: return null;
    }
  };

  return (
    <div className="min-h-screen bg-gray-950">
      <HostImpersonationBanner />
      {/* Header */}
      {currentStep > 0 && (
        <header className="fixed top-0 left-0 right-0 h-16 bg-gray-950/95 backdrop-blur border-b border-gray-800 z-50 flex items-center justify-between px-6">
          <Link href="/host/properties" className="text-white hover:text-gray-300">
            <X size={24} />
          </Link>
          
          <div className="flex items-center gap-4">
            <button type="button" className="text-gray-400 hover:text-white flex items-center gap-2">
              <HelpCircle size={18} />
              Questions?
            </button>
            <button
              type="button"
              onClick={handleSaveAndExit}
              disabled={saving || savingDraft}
              className="px-4 py-2 border border-gray-700 text-white rounded-lg hover:bg-gray-800 transition text-sm font-medium disabled:opacity-50"
            >
              {savingDraft ? 'Saving…' : 'Save & exit'}
            </button>
          </div>
        </header>
      )}

      {/* Progress Bar */}
      {currentStep > 0 && (
        <div className="fixed top-16 left-0 right-0 h-1 bg-gray-800 z-40">
          <div 
            className="h-full bg-emerald-500 transition-all duration-300"
            style={{ width: `${((currentStep) / (steps.length - 1)) * 100}%` }}
          />
        </div>
      )}

      {/* Main Content */}
      <main className={currentStep > 0 ? 'pt-24 pb-32' : 'py-12'}>
        {renderStepContent()}
      </main>

      {/* Footer Navigation */}
      {currentStep > 0 && (
        <footer className="fixed bottom-0 left-0 right-0 min-h-20 bg-gray-950 border-t border-gray-800 flex items-center justify-between gap-4 px-6 py-3 z-50">
          <button
            type="button"
            onClick={prevStep}
            className="px-6 py-3 text-white font-semibold underline hover:text-gray-300 transition shrink-0"
          >
            Back
          </button>

          {!canProceed() && getStepBlockers().length > 0 && (
            <p className="text-amber-400/90 text-sm text-center flex-1 hidden sm:block">
              {getStepBlockers().join(' · ')}
            </p>
          )}

          {currentStep < steps.length - 1 ? (
            <button
              type="button"
              onClick={nextStep}
              className={`px-8 py-3 rounded-lg font-semibold transition shrink-0 ${
                canProceed()
                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                  : 'bg-gray-700 text-gray-300 hover:bg-gray-600 cursor-pointer'
              }`}
            >
              Next
            </button>
          ) : (
            <button
              type="button"
              onClick={handleSubmit}
              disabled={saving}
              className="px-8 py-3 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-lg font-semibold transition flex items-center gap-2"
            >
              {saving ? (
                <>
                  <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  Submitting...
                </>
              ) : (
                'Submit for Approval'
              )}
            </button>
          )}
        </footer>
      )}
    </div>
  );
}
