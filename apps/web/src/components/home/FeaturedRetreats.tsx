'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import { motion } from 'framer-motion';
import Link from 'next/link';
import { PropertyCardMedia } from '@/components/properties/PropertyCardMedia';
import { PropertyCardFeatureRow } from '@/components/properties/PropertyCardFeatureRow';
import { BalconyAvailableTag } from '@/components/properties/BalconyAvailableTag';
import { VibeMarkerBadge } from '@/components/properties/VibeMarkerBadge';
import { FeaturedVibesLoading } from '@/components/home/FeaturedVibesLoading';
import {
  formatPublicLocation,
  replaceExactAddressInPublicText,
} from '@/lib/propertyLocationPrivacy';
import { PropertyReviewsModal } from '@/components/properties/PropertyReviewsModal';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { nightsBetweenYmd } from '@/lib/dateUtils';
import { resolveVibeMarker } from '@/lib/consumptionPolicy';
import {
  buildListingHref,
  readStaySearch,
  STAY_SEARCH_CHANGE_EVENT,
  type StaySearchParams,
} from '@/lib/staySearchParams';

interface Retreat {
  id: string;
  name: string;
  location: string;
  description: string;
  rating: number;
  reviews: number;
  price: number;
  images: string[];
  amenities: string[];
  hasBalcony?: boolean;
  badge: string;
  bedrooms: number;
  bathrooms: number;
  guests: number;
  type?: string;
  hostId: string;
  hostName: string;
  hostAvatarUrl: string;
  wellnessFriendly?: boolean;
  wellnessConsumptionIndoorAllowed?: boolean;
  wellnessConsumptionOutdoorAllowed?: boolean;
}

export function FeaturedRetreats() {
  const { user } = useAuth();
  const [retreats, setRetreats] = useState<Retreat[]>([]);
  const [loading, setLoading] = useState(true);
  const retreatIdsKey = useMemo(() => retreats.map((r) => r.id).sort().join('|'), [retreats]);
  const [batchedFavoriteIds, setBatchedFavoriteIds] = useState(() => new Set<string>());
  const [favoritesLoading, setFavoritesLoading] = useState(false);
  const [reviewsModalRetreat, setReviewsModalRetreat] = useState<Retreat | null>(null);
  const [stay, setStay] = useState<StaySearchParams>({});

  useEffect(() => {
    const sync = () => setStay(readStaySearch());
    sync();
    window.addEventListener(STAY_SEARCH_CHANGE_EVENT, sync);
    window.addEventListener('focus', sync);
    return () => {
      window.removeEventListener(STAY_SEARCH_CHANGE_EVENT, sync);
      window.removeEventListener('focus', sync);
    };
  }, []);

  const stayNights =
    stay.checkIn && stay.checkOut ? nightsBetweenYmd(stay.checkIn, stay.checkOut) : 0;

  useEffect(() => {
    const loadFeaturedRetreats = async () => {
      try {
        const res = await fetch('/api/featured-retreats');
        const data = await res.json();
        if (!res.ok) {
          console.error('Error loading featured vibes:', data.error);
          setRetreats([]);
          return;
        }
        const list = Array.isArray(data.retreats) ? data.retreats : [];
        // Hard cap — homepage Featured Vibes always shows at most 6 cards
        setRetreats((list as Retreat[]).slice(0, 6));
      } catch (error) {
        console.error('Error loading featured vibes:', error);
        setRetreats([]);
      } finally {
        setLoading(false);
      }
    };

    loadFeaturedRetreats();
  }, []);

  useEffect(() => {
    if (!user?.id || !retreatIdsKey.length) {
      setBatchedFavoriteIds(new Set());
      setFavoritesLoading(false);
      return;
    }

    const ids = retreatIdsKey.split('|').filter(Boolean);
    let cancelled = false;
    setFavoritesLoading(true);

    void (async () => {
      try {
        const supabase = createClient();
        const { data, error } = await supabase
          .from('favorites')
          .select('property_id')
          .eq('user_id', user.id!)
          .in('property_id', ids);
        if (cancelled) return;
        if (error) {
          console.warn('[FeaturedRetreats] Batch favorites:', error.message);
          setBatchedFavoriteIds(new Set());
          return;
        }
        const next = new Set<string>();
        (data ?? []).forEach((row: { property_id?: string }) => {
          if (row.property_id) next.add(row.property_id);
        });
        if (!cancelled) setBatchedFavoriteIds(next);
      } finally {
        if (!cancelled) setFavoritesLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user?.id, retreatIdsKey]);

  const syncFavoriteToggle = useCallback((pid: string, favorited: boolean) => {
    setBatchedFavoriteIds((prev) => {
      const n = new Set(prev);
      if (favorited) n.add(pid);
      else n.delete(pid);
      return n;
    });
  }, []);

  const favoritesBatchBusy = Boolean(user?.id && favoritesLoading);

  if (loading) {
    return <FeaturedVibesLoading />;
  }

  if (retreats.length === 0) {
    return null;
  }

  return (
    <div className="container mx-auto px-4 sm:px-6 pb-24">
      <div className="flex flex-col md:flex-row md:items-end justify-between mb-12 gap-6">
        <div>
          <h2 className="text-3xl sm:text-4xl font-bold text-white mb-4 tracking-tight">
            Featured <span className="text-primary-500 italic">Vibes</span>
          </h2>
          <p className="text-muted max-w-xl">
            Discover our hand-picked collection of properties designed for your ultimate wellness journey.
          </p>
        </div>
        <Link
          href="/search"
          className="group flex items-center gap-2 text-primary-500 font-bold hover:text-primary-400 transition-colors"
        >
          View all properties
          <svg className="w-5 h-5 group-hover:translate-x-1 transition-transform" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M17 8l4 4m0 0l-4 4m4-4H3" />
          </svg>
        </Link>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 md:gap-8">
        {retreats.map((retreat, index) => (
          <motion.div
            key={retreat.id}
            initial={{ opacity: 0, y: 30 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.8, delay: index * 0.1 }}
          >
            <div className="group block h-full">
            {(() => {
              const vibeMarker = resolveVibeMarker({
                cannabisInside: !!retreat.wellnessConsumptionIndoorAllowed,
                cannabisOutside: !!retreat.wellnessConsumptionOutdoorAllowed,
                hasBalcony: !!retreat.hasBalcony,
              });
              return (
            <div className={`rounded-[2.5rem] h-full p-[2px] ${vibeMarker ? vibeMarker.glowClass : ''}`}>
            <div
              className={`rounded-[2.5rem] overflow-hidden transition-all duration-500 hover:shadow-[0_20px_40px_rgba(0,0,0,0.4)] group-hover:-translate-y-2 h-full flex flex-col ${
                vibeMarker
                  ? `${vibeMarker.cardSurfaceClass} hover:brightness-110`
                  : 'bg-surface border border-white/5 hover:border-primary-500/30'
              }`}
            >
                <div className="relative overflow-hidden group/media">
                  <PropertyCardMedia
                    images={retreat.images}
                    alt={retreat.name}
                    listingHref={buildListingHref(retreat.id, stay)}
                    propertyId={retreat.id}
                    favoriteBatchLoading={user?.id ? favoritesBatchBusy : undefined}
                    favoriteFromBatch={user?.id ? batchedFavoriteIds.has(retreat.id) : undefined}
                    onFavoriteChange={user?.id ? syncFavoriteToggle : undefined}
                    wellnessConsumptionIndoorAllowed={!!retreat.wellnessConsumptionIndoorAllowed}
                    wellnessConsumptionOutdoorAllowed={!!retreat.wellnessConsumptionOutdoorAllowed}
                    hasBalcony={!!retreat.hasBalcony}
                    mainHeightClass="h-56 md:h-64"
                    priority={index < 3}
                  />
                  <div
                    className="pointer-events-none absolute left-0 right-0 top-0 h-56 md:h-64 bg-gradient-to-t from-black/45 via-transparent to-transparent opacity-0 transition-opacity duration-500 group-hover/media:opacity-100"
                    aria-hidden
                  />
                </div>

                <div className="p-5 sm:p-8 flex-1 flex flex-col">
                  <div className="flex gap-4 items-start mb-4">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={retreat.hostAvatarUrl}
                      alt={`Hosted by ${retreat.hostName}`}
                      width={56}
                      height={56}
                      className="h-14 w-14 shrink-0 rounded-full object-cover border border-white/10 bg-white/5"
                    />
                    <div className="flex-1 min-w-0">
                      <Link href={buildListingHref(retreat.id, stay)} className="block text-left">
                        <div className="flex flex-wrap items-center gap-2 mb-1">
                          <h3 className="text-white font-bold text-xl sm:text-2xl group-hover:text-primary-500 transition-colors line-clamp-2">
                            {retreat.name}
                          </h3>
                          {vibeMarker ? (
                            <VibeMarkerBadge marker={vibeMarker} size="sm" />
                          ) : retreat.hasBalcony ? (
                            <BalconyAvailableTag />
                          ) : null}
                        </div>
                      </Link>
                      {retreat.description ? (
                        <p className="text-muted text-sm leading-relaxed line-clamp-3 mb-2">
                          {replaceExactAddressInPublicText(retreat.description, retreat.location)}
                        </p>
                      ) : null}
                      <div className="flex items-center gap-2 text-muted text-sm font-medium">
                        <svg className="w-4 h-4 shrink-0 text-primary-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
                        </svg>
                        <span className="line-clamp-2">{formatPublicLocation(retreat.location)}</span>
                      </div>
                    </div>
                  </div>

                  <PropertyCardFeatureRow
                    propertyType={retreat.type}
                    guests={retreat.guests}
                    bedrooms={retreat.bedrooms}
                    bathrooms={retreat.bathrooms}
                    className="mb-4"
                  />

                  <div className="flex items-center justify-between mt-auto pt-6 border-t border-white/5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-white font-bold">{retreat.rating}</span>
                      <svg className="w-4 h-4 text-primary-500 fill-current" viewBox="0 0 20 20">
                        <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                      </svg>
                      {retreat.reviews > 0 ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setReviewsModalRetreat(retreat);
                          }}
                          className="text-muted text-xs font-medium hover:text-white transition-colors underline-offset-2 hover:underline"
                        >
                          ({retreat.reviews} reviews)
                        </button>
                      ) : null}
                    </div>
                    <div className="text-right">
                      <div>
                        <span className="text-white font-black text-xl">${retreat.price}</span>
                        <span className="text-muted text-sm ml-1">/ night</span>
                      </div>
                      {stayNights > 0 ? (
                        <p className="text-white font-semibold text-sm mt-0.5">
                          ${retreat.price * stayNights}{' '}
                          <span className="text-muted font-normal text-xs">
                            for {stayNights} {stayNights === 1 ? 'night' : 'nights'}
                          </span>
                        </p>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex gap-2 mt-6">
                    <span className="bg-white/5 text-muted text-[10px] font-bold uppercase tracking-wider px-3 py-1.5 rounded-lg border border-white/5">
                      {retreat.badge}
                    </span>
                    {retreat.amenities.map((amenity) => (
                      <span
                        key={amenity}
                        className="bg-white/5 text-muted text-[10px] font-bold uppercase tracking-wider px-3 py-1.5 rounded-lg border border-white/5"
                      >
                        {amenity}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </div>
              );
            })()}
            </div>
          </motion.div>
        ))}
      </div>

      <PropertyReviewsModal
        open={reviewsModalRetreat != null}
        onClose={() => setReviewsModalRetreat(null)}
        propertyId={reviewsModalRetreat?.id ?? ''}
        propertyName={reviewsModalRetreat?.name ?? 'Property'}
        rating={reviewsModalRetreat?.rating}
        reviewCount={reviewsModalRetreat?.reviews}
      />
    </div>
  );
}
