/**
 * Nightly reset: removes everything visitors can create through ATI
 * (promotions, campaigns, price lists). Seed data stays.
 *
 *   npx medusa exec ./src/scripts/reset-harbour.ts
 */
import type { ExecArgs } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"

export default async function resetHarbour({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const promotion = container.resolve(Modules.PROMOTION)
  const pricing = container.resolve(Modules.PRICING)

  const promotions = await promotion.listPromotions({}, { select: ["id"], take: 10000 })
  if (promotions.length) await promotion.deletePromotions(promotions.map((p) => p.id))
  const campaigns = await promotion.listCampaigns({}, { select: ["id"], take: 10000 })
  if (campaigns.length) await promotion.deleteCampaigns(campaigns.map((c) => c.id))
  const priceLists = await pricing.listPriceLists({}, { select: ["id"], take: 10000 })
  if (priceLists.length) await pricing.deletePriceLists(priceLists.map((p) => p.id))

  logger.info(
    `Harbour reset: removed ${promotions.length} promotion(s), ${campaigns.length} campaign(s), ${priceLists.length} price list(s)`
  )
}
