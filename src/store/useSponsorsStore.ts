import { create } from 'zustand';
import { fetchActivePublicSponsors } from '../services/sponsorService';
import {
  selectActiveSponsorByPlacement,
  type ActiveSponsor,
} from '../utils/sponsorUtils';

const SPONSORS_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

interface SponsorsStoreState {
  sponsors: ActiveSponsor[];
  sponsoredPack: ActiveSponsor | null;
  featuredPickSponsor: ActiveSponsor | null;
  brandedRaceSponsor: ActiveSponsor | null;
  lastFetchedAt: number | null;
  loading: boolean;
  loadSponsors: (opts?: { force?: boolean }) => Promise<void>;
}

let inFlight: Promise<void> | null = null;

export const useSponsorsStore = create<SponsorsStoreState>((set, get) => ({
  sponsors: [],
  sponsoredPack: null,
  featuredPickSponsor: null,
  brandedRaceSponsor: null,
  lastFetchedAt: null,
  loading: false,

  loadSponsors: async (opts) => {
    const { lastFetchedAt } = get();
    const now = Date.now();
    if (
      !opts?.force &&
      lastFetchedAt !== null &&
      now - lastFetchedAt < SPONSORS_CACHE_TTL_MS
    ) {
      return;
    }

    if (inFlight) return inFlight;

    set({ loading: true });
    inFlight = (async () => {
      try {
        const list = await fetchActivePublicSponsors();
        const ts = Date.now();
        set({
          sponsors: list,
          sponsoredPack: selectActiveSponsorByPlacement(list, 'sponsored_pack', ts),
          featuredPickSponsor: selectActiveSponsorByPlacement(
            list,
            'featured_community_pick',
            ts
          ),
          brandedRaceSponsor: selectActiveSponsorByPlacement(
            list,
            'branded_race_room',
            ts
          ),
          lastFetchedAt: ts,
          loading: false,
        });
      } catch {
        set({ loading: false });
      } finally {
        inFlight = null;
      }
    })();

    return inFlight;
  },
}));
