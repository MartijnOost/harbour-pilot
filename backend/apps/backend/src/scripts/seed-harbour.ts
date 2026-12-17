/**
 * Seeds the Harbour Group pilot world on top of a fresh Medusa install.
 *
 *   npx medusa exec ./src/scripts/seed-harbour.ts
 *
 * Creates three brands (sales channels) with a publishable key each, a
 * "Members" customer group, a small grocery catalogue, and one user per team.
 * Team passwords come from the environment (HARBOUR_PW_<TEAM>), never from
 * this file. Safe to run again: existing records are reused.
 *
 * In a guest copy (HARBOUR_KIND=guest) stock is counted and one brand runs a
 * promotion for one product, because that is where a guest wraps Catalogue and
 * stock in the workshop. The first Harbour counts no stock.
 */
import type { ExecArgs } from "@medusajs/framework/types"
import {
  ContainerRegistrationKeys,
  MedusaError,
  Modules,
  ProductStatus,
} from "@medusajs/framework/utils"
import {
  createApiKeysWorkflow,
  createCustomerAccountWorkflow,
  createCustomerGroupsWorkflow,
  createInventoryLevelsWorkflow,
  linkCustomersToCustomerGroupWorkflow,
  createProductsWorkflow,
  createPromotionsWorkflow,
  createSalesChannelsWorkflow,
  createUserAccountWorkflow,
  deleteCampaignsWorkflow,
  deleteProductsWorkflow,
  deletePromotionsWorkflow,
  linkSalesChannelsToApiKeyWorkflow,
  linkSalesChannelsToStockLocationWorkflow,
} from "@medusajs/medusa/core-flows"

const BRANDS = [
  { key: "fresh", name: "Harbour Fresh", description: "Full-range supermarket" },
  { key: "market", name: "Harbour Market", description: "Discount format" },
  { key: "express", name: "Harbour Express", description: "Convenience stores" },
]

const PRODUCTS: [string, string, string, number][] = [
  ["Organic whole milk 1L", "milk-1l", "Dairy", 1.39],
  ["Free-range eggs, 10 pack", "eggs-10", "Dairy", 3.19],
  ["Sourdough loaf", "sourdough", "Bakery", 3.49],
  ["Fairtrade bananas 1kg", "bananas-1kg", "Produce", 1.89],
  ["Vine tomatoes 500g", "tomatoes-500g", "Produce", 2.29],
  ["Ground coffee 250g", "coffee-250g", "Pantry", 4.99],
  ["Spaghetti 500g", "spaghetti-500g", "Pantry", 1.09],
  ["Extra virgin olive oil 500ml", "olive-oil-500ml", "Pantry", 7.49],
  ["Greek yoghurt 500g", "yoghurt-500g", "Dairy", 2.59],
  ["Dark chocolate 72% 100g", "chocolate-100g", "Pantry", 2.19],
]

/** The products a fresh Medusa install comes with. They are removed; nothing else is. */
const DEMO_HANDLES = ["t-shirt", "sweatshirt", "sweatpants", "shorts"]

/** A guest copy is where the workshop runs: a guest wraps Catalogue and stock there. */
const GUEST = process.env.HARBOUR_KIND === "guest"

/** Stock on the first day of a guest copy, by product. */
const STOCK: Record<string, number> = {
  "milk-1l": 180,
  "eggs-10": 96,
  "sourdough": 24,
  "bananas-1kg": 320,
  "tomatoes-500g": 150,
  "coffee-250g": 210,
  "spaghetti-500g": 400,
  "olive-oil-500ml": 85,
  "yoghurt-500g": 130,
  "chocolate-100g": 260,
}

/**
 * The one promotion a guest copy starts with. It is Harbour Market's, so it shows in that shop only
 * and the shoppers of the QA agent, who shop at Harbour Fresh, do not meet it. It keeps to the
 * promotion guardrails: a percentage under the limit, in a campaign of at most 31 days.
 */
const OFFER = {
  code: "MARKET-OLIVE-OIL",
  name: "Olive oil weeks",
  handle: "olive-oil-500ml",
  percent: 20,
  days: 29,
}

/** One user per team. `team` drives what the API lets the caller do. */
const TEAMS = [
  { env: "PLATFORM", email: "promotions@harbour.test", name: "Promotions & Pricing", team: "promotions-pricing", brand: null },
  { env: "FRESH", email: "marketing@fresh.harbour.test", name: "Harbour Fresh marketing", team: "brand", brand: "fresh" },
  { env: "MARKET", email: "marketing@market.harbour.test", name: "Harbour Market marketing", team: "brand", brand: "market" },
  { env: "PARTNER", email: "agent@partner.harbour.test", name: "Partner agent", team: "partner", brand: null },
  { env: "PURCHASING", email: "purchasing@harbour.test", name: "Purchasing", team: "purchasing", brand: null },
  { env: "CATALOGUE", email: "catalogue@harbour.test", name: "Catalogue and stock", team: "catalogue", brand: null },
]

export default async function seedHarbour({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const auth = container.resolve(Modules.AUTH)
  const userModule = container.resolve(Modules.USER)

  // ---- Brands -------------------------------------------------------------
  const { data: existingChannels } = await query.graph({
    entity: "sales_channel",
    fields: ["id", "name"],
  })
  const { data: locations } = await query.graph({
    entity: "stock_location",
    fields: ["id"],
  })
  const channels: Record<string, string> = {}
  const keys: Record<string, string> = {}

  for (const brand of BRANDS) {
    let channel: { id: string } | undefined = existingChannels.find((c) => c.name === brand.name)
    if (!channel) {
      const { result } = await createSalesChannelsWorkflow(container).run({
        input: { salesChannelsData: [{ name: brand.name, description: brand.description }] },
      })
      channel = result[0]
      await linkSalesChannelsToStockLocationWorkflow(container).run({
        input: { id: locations[0].id, add: [channel!.id] },
      })
    }
    channels[brand.key] = channel!.id

    const { data: existingKeys } = await query.graph({
      entity: "api_key",
      fields: ["id", "token", "title"],
      filters: { title: `${brand.name} storefront` },
    })
    let key: { id: string; token: string } = existingKeys[0]
    if (!key) {
      const { result } = await createApiKeysWorkflow(container).run({
        input: { api_keys: [{ title: `${brand.name} storefront`, type: "publishable", created_by: "" }] },
      })
      key = result[0]
      await linkSalesChannelsToApiKeyWorkflow(container).run({
        input: { id: key.id, add: [channel!.id] },
      })
    }
    keys[brand.key] = key.token
  }
  logger.info(`Brands ready: ${Object.keys(channels).join(", ")}`)

  // ---- Members ------------------------------------------------------------
  const { data: groups } = await query.graph({
    entity: "customer_group",
    fields: ["id", "name"],
    filters: { name: "Members" },
  })
  let members: { id: string } = groups[0]
  if (!members) {
    const { result } = await createCustomerGroupsWorkflow(container).run({
      input: { customersData: [{ name: "Members" }] },
    })
    members = result[0]
  }

  // One member, so the member discount can be checked end to end (used by the tester).
  const customerModule = container.resolve(Modules.CUSTOMER)
  const memberEmail = "member@harbour.test"
  let [member] = await customerModule.listCustomers({ email: memberEmail })
  if (!member && process.env.HARBOUR_PW_MEMBER) {
    const registered = await auth.register("emailpass", {
      body: { email: memberEmail, password: process.env.HARBOUR_PW_MEMBER },
    } as never)
    if (!registered.success || !registered.authIdentity) {
      throw new MedusaError(MedusaError.Types.UNEXPECTED_STATE, `Could not register ${memberEmail}: ${registered.error}`)
    }
    const { result } = await createCustomerAccountWorkflow(container).run({
      input: {
        authIdentityId: registered.authIdentity.id,
        customerData: { email: memberEmail, first_name: "Mia", last_name: "Member" },
      },
    })
    member = result as never
    await linkCustomersToCustomerGroupWorkflow(container).run({
      input: { id: members.id, add: [member.id] },
    })
  }

  // ---- Catalogue ----------------------------------------------------------
  const { data: products } = await query.graph({
    entity: "product",
    fields: ["id", "handle"],
  })
  // Only the products Medusa itself came with are removed. Until 17 Dec every product that was not on
  // the list above went at each deploy, and with it any product a team had added since.
  const demo = products.filter((p) => DEMO_HANDLES.includes(p.handle))
  if (demo.length) {
    await deleteProductsWorkflow(container).run({ input: { ids: demo.map((p) => p.id) } })
  }
  const missing = PRODUCTS.filter(([, handle]) => !products.some((p) => p.handle === handle))
  if (missing.length) {
    const { data: profiles } = await query.graph({ entity: "shipping_profile", fields: ["id"] })
    await createProductsWorkflow(container).run({
      input: {
        products: missing.map(([title, handle, aisle, price]) => ({
          title,
          handle,
          subtitle: aisle,
          status: ProductStatus.PUBLISHED,
          shipping_profile_id: profiles[0].id,
          options: [{ title: "Pack", values: ["Standard"] }],
          variants: [
            {
              title: "Standard",
              sku: handle.toUpperCase(),
              // In a guest copy stock is counted, and an order is still taken when a product has run
              // out, as it was before stock was counted. Stopping that is a business decision.
              manage_inventory: GUEST,
              allow_backorder: GUEST,
              options: { Pack: "Standard" },
              prices: [{ amount: price, currency_code: "eur" }],
            },
          ],
          sales_channels: Object.values(channels).map((id) => ({ id })),
        })) as never,
      },
    })
  }
  logger.info(`Catalogue ready: ${PRODUCTS.length} products`)

  // ---- A guest copy: counted stock and one running promotion ----------------
  if (GUEST) {
    const warehouse = locations[0].id
    const { data: items } = await query.graph({
      entity: "inventory_item",
      fields: ["id", "sku", "location_levels.location_id"],
    })
    const stockOf = (handle: string) => items.find((i) => i.sku === handle.toUpperCase())
    const levels = PRODUCTS.flatMap(([, handle]) => {
      const item = stockOf(handle)
      const counted = (item?.location_levels ?? []).some((l) => l?.location_id === warehouse)
      return item && !counted
        ? [{ inventory_item_id: item.id, location_id: warehouse, stocked_quantity: STOCK[handle] ?? 100 }]
        : []
    })
    if (levels.length) {
      await createInventoryLevelsWorkflow(container).run({ input: { inventory_levels: levels } })
    }
    const uncounted = PRODUCTS.filter(([, handle]) => !stockOf(handle))
    if (uncounted.length) {
      // Products made before stock was counted have no stock record. A reset makes them again.
      logger.warn(`Stock is not counted for ${uncounted.length} products: reset the copy (deploy/guest-reset.txt)`)
    }
    logger.info(`Stock ready: ${levels.length} set, ${PRODUCTS.length - uncounted.length} counted`)

    const { data: offers } = await query.graph({
      entity: "promotion",
      fields: ["id", "code", "campaign.id", "campaign.ends_at"],
      filters: { code: OFFER.code },
    })
    const inAWeek = Date.now() + 7 * 864e5
    const running = offers.some((p) => p.campaign?.ends_at && new Date(p.campaign.ends_at).getTime() > inAWeek)
    if (!running) {
      // An offer that has ended, or ends within a week, makes way for a new one.
      if (offers.length) {
        await deletePromotionsWorkflow(container).run({ input: { ids: offers.map((p) => p.id) } })
        const campaigns = offers.map((p) => p.campaign?.id).filter((id): id is string => !!id)
        if (campaigns.length) {
          await deleteCampaignsWorkflow(container).run({ input: { ids: campaigns } })
        }
      }
      const { data: targets } = await query.graph({
        entity: "product",
        fields: ["id"],
        filters: { handle: OFFER.handle },
      })
      if (targets[0]) {
        const day = new Date().toISOString().slice(0, 10)
        await createPromotionsWorkflow(container).run({
          input: {
            promotionsData: [
              {
                code: OFFER.code,
                type: "standard",
                status: "active",
                is_automatic: true,
                campaign: {
                  name: OFFER.name,
                  campaign_identifier: `market-olive-oil-${day}`,
                  starts_at: new Date(Date.now() - 864e5),
                  ends_at: new Date(Date.now() + OFFER.days * 864e5),
                },
                application_method: {
                  type: "percentage",
                  value: OFFER.percent,
                  target_type: "items",
                  allocation: "across",
                  target_rules: [{ attribute: "items.product.id", operator: "in", values: [targets[0].id] }],
                },
                rules: [{ attribute: "sales_channel_id", operator: "in", values: [channels.market] }],
              },
            ] as never,
          },
        })
      }
    }
    logger.info(`Offer ready: ${OFFER.code}`)
  }

  // ---- Team users ---------------------------------------------------------
  for (const team of TEAMS) {
    const password = process.env[`HARBOUR_PW_${team.env}`]
    const metadata = {
      team: team.team,
      brand: team.brand,
      sales_channel_id: team.brand ? channels[team.brand] : null,
    }
    const [existing] = await userModule.listUsers({ email: team.email })
    if (existing) {
      await userModule.updateUsers({ id: existing.id, metadata })
      continue
    }
    if (!password) {
      logger.warn(`Skipping ${team.email}: HARBOUR_PW_${team.env} is not set`)
      continue
    }
    const { success, authIdentity, error } = await auth.register("emailpass", {
      body: { email: team.email, password },
    } as never)
    if (!success || !authIdentity) {
      throw new MedusaError(MedusaError.Types.UNEXPECTED_STATE, `Could not register ${team.email}: ${error}`)
    }
    await createUserAccountWorkflow(container).run({
      input: {
        authIdentityId: authIdentity.id,
        userData: { email: team.email, first_name: team.name, metadata },
      },
    })
  }
  logger.info("Team users ready")

  // Printed for the storefront and ATI configuration; publishable keys are
  // public by design.
  console.log(
    "HARBOUR_SEED " +
      JSON.stringify({ channels, publishable_keys: keys, members_group_id: members.id })
  )
}
