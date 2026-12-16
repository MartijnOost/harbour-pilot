/**
 * Seeds the Harbour Group pilot world on top of a fresh Medusa install.
 *
 *   npx medusa exec ./src/scripts/seed-harbour.ts
 *
 * Creates three brands (sales channels) with a publishable key each, a
 * "Members" customer group, a small grocery catalogue, and one user per team.
 * Team passwords come from the environment (HARBOUR_PW_<TEAM>), never from
 * this file. Safe to run again: existing records are reused.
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
  linkCustomersToCustomerGroupWorkflow,
  createProductsWorkflow,
  createSalesChannelsWorkflow,
  createUserAccountWorkflow,
  deleteProductsWorkflow,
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
  const stale = products.filter((p) => !PRODUCTS.some(([, handle]) => handle === p.handle))
  if (stale.length) {
    await deleteProductsWorkflow(container).run({ input: { ids: stale.map((p) => p.id) } })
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
              manage_inventory: false,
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
