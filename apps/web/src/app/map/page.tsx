'use client';

import { useState, useEffect } from 'react';
import { createClient } from '@/lib/supabase/client';
import Link from 'next/link';
import { listingCardImagesFromRow } from '@/lib/propertyImageUrls';
import PropertiesMap from '@/components/PropertiesMap';

interface Listing {
  id: string;
  name: string;
  location: string;
  price: number;
  coordinates?: { lat: number; lng: number };
  images?: string[];
  status?: 'active' | 'draft' | 'inactive';
}

export default function MapPage() {
  const [listings, setListings] = useState<Listing[]>([]);
  const [listingsWithCoords, setListingsWithCoords] = useState<Listing[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const loadProperties = async () => {
      setLoading(true);
      
      try {
        const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
        const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
        const isSupabaseConfigured = supabaseUrl && 
                                      supabaseUrl !== '' &&
                                      supabaseUrl !== 'https://placeholder.supabase.co' &&
                                      supabaseKey &&
                                      supabaseKey !== '' &&
                                      supabaseKey !== 'placeholder-key';
        
        let propertiesData: any[] = [];
        let loadedViaBrowse = false;

        if (isSupabaseConfigured) {
          try {
            const res = await fetch('/api/properties/catalog', { method: 'GET' });
            if (res.ok) {
              const payload = await res.json();
              propertiesData = payload.properties ?? [];
              loadedViaBrowse = Array.isArray(propertiesData) && propertiesData.length > 0;
            }
            if (!loadedViaBrowse) {
              const browseRes = await fetch('/api/properties/browse?limit=48', { method: 'GET' });
              if (browseRes.ok) {
                const payload = await browseRes.json();
                const raw = payload.properties ?? [];
                const fat =
                  Array.isArray(raw?.[0]?.images) &&
                  (raw[0].images.length > 3 ||
                    raw[0].images.some(
                      (u: unknown) =>
                        typeof u === 'string' && (u.startsWith('data:') || u.length > 2500)
                    ));
                if (!fat) {
                  propertiesData = raw;
                  loadedViaBrowse = propertiesData.length > 0;
                }
              }
            }
            if (loadedViaBrowse) {
              propertiesData = propertiesData.map((p: any) => {
                const id = typeof p?.id === 'string' ? p.id : '';
                const cover =
                  typeof p?.cover_image === 'string' && p.cover_image.startsWith('http')
                    ? p.cover_image
                    : Array.isArray(p?.images)
                      ? p.images.find(
                          (u: unknown) =>
                            typeof u === 'string' && u.startsWith('http') && u.length < 2000
                        )
                      : null;
                return {
                  ...p,
                  images: cover
                    ? [cover]
                    : id
                      ? [`/api/properties/${encodeURIComponent(id)}/cover`]
                      : [],
                };
              });
            }
          } catch (e) {
            console.warn('[Map] browse failed', e);
          }
        }

        // Fallback to localStorage if Supabase is not configured or browse failed
        if (!isSupabaseConfigured || !loadedViaBrowse) {
          console.log('[Map] Loading properties from localStorage fallback');
          const allProperties: any[] = [];
          
          // Check all localStorage keys for properties
          const keys = Object.keys(localStorage);
          keys.forEach(key => {
            if (key.startsWith('properties_')) {
              try {
                const userProperties = JSON.parse(localStorage.getItem(key) || '[]');
                // Only include active properties - same filter as search page
                const activeProperties = userProperties.filter((p: any) => 
                  p.status === 'active' || !p.status // Include properties without status as active
                );
                allProperties.push(...activeProperties);
              } catch (e) {
                console.error('[Map] Error parsing localStorage properties:', e);
              }
            }
          });
          
          if (allProperties.length > 0) {
            propertiesData = allProperties;
            console.log('[Map] Found', allProperties.length, 'properties from localStorage');
          }
        }

        // Transform data to Listing format with coordinates
        const transformedListings: Listing[] = (propertiesData || []).map((p: any) => {
          // Try multiple ways to extract coordinates
          let coords: { lat: number; lng: number } | undefined = undefined;
          
          // Method 1: Check for coordinates object
          if (p.coordinates && p.coordinates.lat && p.coordinates.lng) {
            const lat = Number(p.coordinates.lat);
            const lng = Number(p.coordinates.lng);
            if (!isNaN(lat) && !isNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
              coords = { lat, lng };
            }
          }
          
          // Method 2: Check for separate latitude/longitude fields
          if (!coords && p.latitude && p.longitude) {
            const lat = Number(p.latitude);
            const lng = Number(p.longitude);
            if (!isNaN(lat) && !isNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
              coords = { lat, lng };
            }
          }
          
          // Method 3: Check for lat/lng fields (alternative naming)
          if (!coords && p.lat && p.lng) {
            const lat = Number(p.lat);
            const lng = Number(p.lng);
            if (!isNaN(lat) && !isNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
              coords = { lat, lng };
            }
          }

          return {
            id: p.id,
            name: p.name || p.title || 'Untitled Property',
            location: p.location || '',
            price: p.price ? Number(p.price) : 0,
            status: p.status || 'active',
            images: listingCardImagesFromRow(p),
            coordinates: coords,
          };
        });

        // Debug: Log detailed information about properties and coordinates
        const withCoords = transformedListings.filter(l => l.coordinates);
        const withoutCoords = transformedListings.filter(l => !l.coordinates);
        
        console.log('[Map] Properties Analysis:', {
          total: transformedListings.length,
          withCoords: withCoords.length,
          withoutCoords: withoutCoords.length,
          propertiesWithCoords: withCoords.map(l => ({
            id: l.id,
            name: l.name,
            location: l.location,
            coords: l.coordinates,
          })),
          propertiesWithoutCoords: withoutCoords.slice(0, 10).map(l => ({
            id: l.id,
            name: l.name,
            location: l.location,
          })),
        });
        
        // Log sample of raw data to see what fields are available
        if (propertiesData.length > 0) {
          console.log('[Map] Sample raw property data:', {
            sample: propertiesData[0],
            allFields: Object.keys(propertiesData[0]),
          });
          
          // Log all properties with their coordinate status
          console.log('[Map] All properties coordinate status:', 
            propertiesData.map((p: any) => ({
              id: p.id,
              name: p.name,
              location: p.location,
              hasCoordinates: !!(p.coordinates || (p.latitude && p.longitude) || (p.lat && p.lng)),
              coordinates: p.coordinates,
              latitude: p.latitude,
              longitude: p.longitude,
              lat: p.lat,
              lng: p.lng,
            }))
          );
        }

        // Debug: Check Miami properties specifically
        const miamiProperties = transformedListings.filter(l => 
          l.location && l.location.toLowerCase().includes('miami')
        );
        if (miamiProperties.length > 0) {
          console.log('[Map] Miami Properties Analysis:', {
            total: miamiProperties.length,
            properties: miamiProperties.map(p => ({
              id: p.id,
              name: p.name,
              location: p.location,
              coordinates: p.coordinates,
              hasCoords: !!p.coordinates,
            })),
            uniqueCoordinates: Array.from(new Set(
              miamiProperties
                .filter(p => p.coordinates)
                .map(p => `${p.coordinates!.lat.toFixed(6)},${p.coordinates!.lng.toFixed(6)}`)
            )),
            coordinateGroups: (() => {
              const groups: { [key: string]: number } = {};
              miamiProperties.forEach(p => {
                if (p.coordinates) {
                  const key = `${p.coordinates.lat.toFixed(6)},${p.coordinates.lng.toFixed(6)}`;
                  groups[key] = (groups[key] || 0) + 1;
                }
              });
              return groups;
            })(),
            rawMiamiData: propertiesData
              .filter((p: any) => p.location && p.location.toLowerCase().includes('miami'))
              .map((p: any) => ({
                id: p.id,
                name: p.name,
                location: p.location,
                coordinates: p.coordinates,
                latitude: p.latitude,
                longitude: p.longitude,
                lat: p.lat,
                lng: p.lng,
              })),
          });
        }

        setListings(transformedListings);
        setListingsWithCoords(withCoords);
      } catch (error) {
        console.error('Error loading properties:', error);
        setListings([]);
      } finally {
        setLoading(false);
      }
    };

    loadProperties();
  }, []);

  return (
    <div className="min-h-screen bg-gray-950">
      {/* Header */}
      <div className="bg-emerald-600 py-6 px-4">
        <div className="container mx-auto">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl md:text-3xl font-bold text-white mb-2">
                Explore Properties on Map
              </h1>
              <p className="text-emerald-50 text-sm md:text-base">
                {loading ? 'Loading...' : (
                  <>
                    {listingsWithCoords.length} of {listings.length} properties on map
                    {listings.length > listingsWithCoords.length && (
                      <span className="block text-xs text-emerald-100/70 mt-1">
                        {listings.length - listingsWithCoords.length} properties missing coordinates
                      </span>
                    )}
                  </>
                )}
              </p>
            </div>
            <Link
              href="/search"
              className="px-4 py-2 bg-white text-emerald-600 rounded-lg hover:bg-emerald-50 transition font-semibold text-sm"
            >
              List View
            </Link>
          </div>
        </div>
      </div>

      {/* Map Container */}
      <div className="relative w-full" style={{ height: 'calc(100dvh - 120px)' }}>
        {loading ? (
          <div className="absolute inset-0 flex items-center justify-center bg-[#FAF3EA] dark:bg-gray-900">
            <div className="text-center">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-[#193F25] dark:border-emerald-500 mx-auto mb-4"></div>
              <p className="text-[#193F25] dark:text-white">Loading map...</p>
            </div>
          </div>
        ) : (
          <PropertiesMap 
            properties={listings} 
            className="w-full h-full"
            height="100%"
          />
        )}
      </div>
    </div>
  );
}

