import { listPromoBanners } from "@lib/data/banners"

const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("en-GB", {
        timeZone: "Europe/Amsterdam",
        weekday: "long",
        day: "numeric",
        month: "long",
      })
    : ""

/** Shows what the Promotions & Pricing API says is on offer for this brand. */
export default async function PromoBanner() {
  const banners = await listPromoBanners()

  if (!banners.length) {
    return null
  }

  return (
    <div data-testid="promo-banner" className="bg-[#0b4f6c] text-white">
      {banners.map((banner) => (
        <div
          key={banner.id}
          className="content-container flex flex-wrap items-center justify-center gap-x-3 gap-y-1 py-3 text-center text-sm"
        >
          <span className="rounded-full bg-[#ffd166] px-2.5 py-0.5 font-semibold text-[#0b4f6c]">
            {banner.members_only ? "Members" : "Everyone"}
          </span>
          <span className="font-semibold">{banner.title}</span>
          <span className="opacity-80">
            {banner.live
              ? `until ${when(banner.ends_at)}`
              : `from ${when(banner.starts_at)} to ${when(banner.ends_at)}`}
            {" · applied automatically at checkout"}
          </span>
        </div>
      ))}
    </div>
  )
}
