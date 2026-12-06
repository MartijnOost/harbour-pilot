/**
 * GET /store/harbour/banners
 *
 * Active automatic promotions for the brand behind the publishable key, in a
 * shape a storefront or app can show as a banner. Only public facts leave the
 * API: no rule ids, no budgets.
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const channelIds: string[] =
    (req as MedusaRequest & {
      publishable_key_context?: { sales_channel_ids?: string[] }
    }).publishable_key_context?.sales_channel_ids ?? []

  const { data: promotions } = await query.graph({
    entity: "promotion",
    fields: [
      "id",
      "code",
      "status",
      "is_automatic",
      "application_method.type",
      "application_method.value",
      "application_method.target_type",
      "campaign.name",
      "campaign.starts_at",
      "campaign.ends_at",
      "rules.attribute",
      "rules.operator",
      "rules.values.value",
    ],
    filters: { is_automatic: true, status: "active" },
  })

  const now = Date.now()
  const banners = promotions
    .filter((p: any) => {
      const starts = p.campaign?.starts_at && new Date(p.campaign.starts_at).getTime()
      const ends = p.campaign?.ends_at && new Date(p.campaign.ends_at).getTime()
      if (!ends || ends < now) {
        return false
      }
      const channelRule = (p.rules ?? []).find(
        (r: any) => r.attribute === "sales_channel_id"
      )
      const inBrand =
        !channelRule ||
        (channelRule.values ?? []).some((v: any) => channelIds.includes(v.value))
      return inBrand && (!starts || starts <= now + 7 * 864e5)
    })
    .map((p: any) => ({
      id: p.id,
      code: p.code,
      title: p.campaign?.name ?? p.code,
      discount:
        p.application_method?.type === "percentage"
          ? `${Number(p.application_method.value)}%`
          : null,
      members_only: (p.rules ?? []).some(
        (r: any) => r.attribute === "customer.groups.id"
      ),
      starts_at: p.campaign?.starts_at ?? null,
      ends_at: p.campaign?.ends_at ?? null,
      live: !p.campaign?.starts_at || new Date(p.campaign.starts_at).getTime() <= now,
    }))

  res.json({ banners })
}
