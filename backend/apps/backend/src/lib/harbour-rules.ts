/**
 * Harbour Group product rules for the Promotions & Pricing API.
 *
 * These live in the product, not in any caller: every client of the API
 * (admin dashboard, scripts, ATI) gets the same answer.
 *
 * 1. Team rights: what each team may call.
 * 2. Limits: what a promotion or campaign may look like, whoever asks.
 */
import type {
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import {
  ContainerRegistrationKeys,
  MedusaError,
  Modules,
} from "@medusajs/framework/utils"
import { countCheck, maxPercentage } from "./confirmed-rules"

export const LIMITS = {
  /**
   * Highest percentage discount a promotion may give. This is the value built
   * into the code: it only counts when the team has confirmed no rule for it
   * in ontology/promotions-pricing.rules.json (see confirmed-rules.ts).
   */
  max_percentage: Number(process.env.HARBOUR_MAX_PERCENTAGE ?? 30),
  /** Longest a campaign may run, in days. */
  max_campaign_days: Number(process.env.HARBOUR_MAX_CAMPAIGN_DAYS ?? 31),
}

type Rule = [method: string, path: RegExp]

/** What each team may call on the Admin API. Anything else is refused. */
export const TEAM_RIGHTS: Record<string, Rule[]> = {
  "promotions-pricing": [
    ["GET", /^\/admin\/users\/me$/],
    ["*", /^\/admin\/promotions(\/.*)?$/],
    ["*", /^\/admin\/campaigns(\/.*)?$/],
    ["*", /^\/admin\/price-lists(\/.*)?$/],
    ["*", /^\/admin\/price-preferences(\/.*)?$/],
    ["GET", /^\/admin\/customer-groups(\/.*)?$/],
    ["GET", /^\/admin\/products(\/.*)?$/],
  ],
  brand: [
    ["GET", /^\/admin\/users\/me$/],
    ["GET", /^\/admin\/promotions(\/[^/]+)?$/],
    ["POST", /^\/admin\/promotions$/],
    ["GET", /^\/admin\/campaigns(\/[^/]+)?$/],
    ["POST", /^\/admin\/campaigns$/],
    ["GET", /^\/admin\/customer-groups(\/[^/]+)?$/],
    ["GET", /^\/admin\/products(\/[^/]+)?$/],
  ],
  partner: [["GET", /^\/admin\/users\/me$/]],
  // Buys the stock and watches the margin: it may look, not change. What it wants changed, it proposes.
  purchasing: [
    ["GET", /^\/admin\/users\/me$/],
    ["GET", /^\/admin\/promotions(\/[^/]+)?$/],
    ["GET", /^\/admin\/campaigns(\/[^/]+)?$/],
    ["GET", /^\/admin\/price-lists(\/[^/]+)?$/],
    ["GET", /^\/admin\/customer-groups(\/[^/]+)?$/],
    ["GET", /^\/admin\/products(\/[^/]+)?$/],
  ],
  // Decides what the shop sells: it may look at the products and add one. It also keeps the
  // collections and categories the shop groups its products by: it may make them, put products
  // in them, and remove a category. It cannot change or remove a product.
  catalogue: [
    ["GET", /^\/admin\/users\/me$/],
    ["GET", /^\/admin\/products(\/[^/]+)?$/],
    ["POST", /^\/admin\/products$/],
    ["GET", /^\/admin\/collections(\/[^/]+)?$/],
    ["POST", /^\/admin\/collections$/],
    ["POST", /^\/admin\/collections\/[^/]+\/products$/],
    ["GET", /^\/admin\/product-categories(\/[^/]+)?$/],
    ["POST", /^\/admin\/product-categories$/],
    ["DELETE", /^\/admin\/product-categories\/[^/]+$/],
    ["POST", /^\/admin\/product-categories\/[^/]+\/products$/],
  ],
}

type Caller = { team?: string; brand?: string; sales_channel_id?: string }

async function resolveCaller(req: MedusaRequest): Promise<Caller | null> {
  const auth = (req as MedusaRequest & {
    auth_context?: { actor_id?: string; actor_type?: string }
  }).auth_context
  if (!auth?.actor_id || auth.actor_type !== "user") {
    return null
  }
  const users = req.scope.resolve(Modules.USER)
  const user = await users.retrieveUser(auth.actor_id, {
    select: ["id", "metadata"],
  })
  return (user.metadata ?? {}) as Caller
}

/** Refuses calls outside the caller's team rights. Users without a team own the platform. */
export async function enforceTeamRights(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction
) {
  const caller = await resolveCaller(req)
  if (!caller?.team) {
    return next()
  }
  const path = req.baseUrl + (req.path === "/" ? "" : req.path)
  countCheck("team-rights", "built_in")
  const allowed = (TEAM_RIGHTS[caller.team] ?? []).some(
    ([method, pattern]) =>
      (method === "*" || method === req.method) && pattern.test(path)
  )
  if (!allowed) {
    return next(
      new MedusaError(
        MedusaError.Types.FORBIDDEN,
        `Not allowed for team "${caller.team}": ${req.method} ${path}`
      )
    )
  }
  ;(req as MedusaRequest & { harbour_caller?: Caller }).harbour_caller = caller
  if (
    caller.team === "brand" &&
    req.method === "GET" &&
    /^\/admin\/promotions(\/|$)/.test(path)
  ) {
    const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
    const { data } = await query.graph({
      entity: "promotion",
      fields: ["id", "rules.attribute", "rules.values.value"],
    })
    const own = new Set(
      data
        .filter((p: any) =>
          (p.rules ?? []).some(
            (r: any) =>
              r.attribute === "sales_channel_id" &&
              (r.values ?? []).some((v: any) => v.value === caller.sales_channel_id)
          )
        )
        .map((p: any) => p.id)
    )
    const id = path.split("/")[3]
    if (id) {
      if (!own.has(id)) {
        return next(
          new MedusaError(
            MedusaError.Types.NOT_FOUND,
            `Promotion with id: ${id} was not found`
          )
        )
      }
    } else {
      const json = res.json.bind(res)
      res.json = ((body: any) => {
        if (body && Array.isArray(body.promotions)) {
          body = {
            ...body,
            promotions: body.promotions.filter((p: any) => own.has(p.id)),
          }
          body.count = body.promotions.length
        }
        return json(body)
      }) as typeof res.json
    }
  }
  next()
}

function refuse(message: string) {
  return new MedusaError(MedusaError.Types.NOT_ALLOWED, message)
}

function campaignWindowError(starts?: string | null, ends?: string | null) {
  countCheck("campaign-window", "built_in")
  if (!starts || !ends) {
    return "A campaign needs a start and an end date."
  }
  const days = (new Date(ends).getTime() - new Date(starts).getTime()) / 864e5
  if (!(days > 0)) {
    return "A campaign must end after it starts."
  }
  if (days > LIMITS.max_campaign_days) {
    return `A campaign may run at most ${LIMITS.max_campaign_days} days (asked: ${Math.ceil(days)}).`
  }
  return null
}

/** Limits on POST /admin/campaigns. */
export function enforceCampaignLimits(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction
) {
  const body = (req.body ?? {}) as Record<string, any>
  const error = campaignWindowError(body.starts_at, body.ends_at)
  next(error ? refuse(error) : undefined)
}

/** Limits on POST /admin/promotions. */
export function enforcePromotionLimits(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction
) {
  const body = (req.body ?? {}) as Record<string, any>
  const caller = (req as MedusaRequest & { harbour_caller?: Caller })
    .harbour_caller
  const method = body.application_method ?? {}

  // A discount is a percentage. A fixed amount cannot be held to the percentage limit: five euro off
  // is 50% of a basket of ten. So a promotion of any other kind is refused, whoever asks.
  if (method.type && method.type !== "percentage") {
    countCheck("percentage-only", "built_in")
    return next(
      refuse(
        `A promotion gives a percentage. A ${method.type} discount could go past the limit of ${maxPercentage(LIMITS.max_percentage).value}%, so it is not allowed.`
      )
    )
  }
  if (method.type === "percentage") {
    // The value comes from the rule the team confirmed, when there is one.
    const max = maxPercentage(LIMITS.max_percentage)
    countCheck("max-percentage", max.source)
    if (Number(method.value) > max.value) {
      return next(
        refuse(
          `A promotion may give at most ${max.value}% (asked: ${method.value}%).`
        )
      )
    }
  }
  countCheck("needs-campaign", "built_in")
  if (!body.campaign_id && !body.campaign) {
    return next(refuse("A promotion must belong to a campaign with an end date."))
  }
  if (body.campaign) {
    const error = campaignWindowError(body.campaign.starts_at, body.campaign.ends_at)
    if (error) {
      return next(refuse(error))
    }
  }
  if (caller?.team === "brand") {
    countCheck("own-brand", "built_in")
    const rule = (body.rules ?? []).find(
      (r: any) => r.attribute === "sales_channel_id"
    )
    const values = rule ? [rule.values].flat() : []
    const ownOnly =
      rule &&
      ["in", "eq"].includes(rule.operator) &&
      values.length === 1 &&
      values[0] === caller.sales_channel_id
    if (!ownOnly) {
      return next(
        refuse(
          `A brand team may only create promotions for its own brand (${caller.brand}).`
        )
      )
    }
  }
  next()
}
