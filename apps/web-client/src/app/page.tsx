import React from 'react';
import type { FeedWorldItem } from '@/lib/api';
import { DiscoveryFeedClient } from '@/components/DiscoveryFeedClient';

export const dynamic = 'force-dynamic';

async function fetchInitialFeed(): Promise<FeedWorldItem[]> {
  const internalApi =
    process.env.INTERNAL_API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? 'http://127.0.0.1:4001';
  try {
    const res = await fetch(`${internalApi}/api/feed?sort=trending`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { items?: FeedWorldItem[] };
    return data.items ?? [];
  } catch {
    return [];
  }
}

export default async function DiscoveryFeedPage() {
  const initialWorlds = await fetchInitialFeed();
  return <DiscoveryFeedClient initialWorlds={initialWorlds} />;
}
