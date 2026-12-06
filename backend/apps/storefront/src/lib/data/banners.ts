"use server"

import { sdk } from "@lib/config"

export type PromoBanner = {
  id: string
  code: string
  title: string
  discount: string | null
  members_only: boolean
  starts_at: string | null
  ends_at: string | null
  live: boolean
}

/**
 * Active promotions for this brand, from the Promotions & Pricing API.
 * Never cached: a promotion created a second ago must show on the next page view.
 */
export const listPromoBanners = async (): Promise<PromoBanner[]> => {
  return await sdk.client
    .fetch<{ banners: PromoBanner[] }>("/store/harbour/banners", {
      cache: "no-store",
    })
    .then(({ banners }) => banners)
    .catch(() => [])
}
