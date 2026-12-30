/**
 * A stand-in for the part of the shop that keeps promotions and campaigns, for tests.
 *
 * It answers the calls the QA agent's own tests make (general-questions.mjs) as the shop does since 30 Dec 2026: the
 * same status, the same `type` and the same sentence. `ati/real-shop.check.mjs` holds it to the real shop: every one
 * of those tests must end the same on both.
 *
 * It can also be a shop that is better or worse in one way, so a test can show what it would say of that shop:
 *   exact     It does what the rules say to the letter: percentages are added in hundredths (`exactSums`), and a
 *             campaign is counted in days of the calendar, in Belgian time (`exactDays`). The shop itself adds in
 *             floating point and counts every 24 hours as a day. When the shop changes one of the two, the stand-in
 *             follows with that one switch: the check on the real shop says so.
 *   onChange  false: it holds its rules only when something is made, as the shop did before 30 Dec 2026.
 *   inTurn    false: it looks first and keeps a moment later, so two calls at the same moment do not see each other.
 *   busy      This many calls that have to wait their turn are answered 409, as when other changes are being made.
 *   down      Every call is answered 502.
 *   now       The moment it is. What ended before it does not count, and a campaign that started keeps its start.
 *
 *   admin     (token, method, path, body) => { status, json }, as the QA agent's own
 *   tokens    { fresh, market, platform }: two brand teams, and Promotions & Pricing
 *   channels  { fresh, market }: each brand's sales channel
 *   ids       { members, products }: a group of customers and two products
 *   calls     every call it got: { as, method, path, body }
 */
const DAY = 864e5
const NEEDS_CAMPAIGN = "A promotion must belong to a campaign with an end date."
const MADE = ["code", "type", "status", "is_automatic", "is_tax_inclusive", "campaign", "campaign_id", "application_method", "rules"]
const CHANGED = ["code", "type", "status", "is_automatic", "is_tax_inclusive", "campaign_id", "application_method"]
const DATES = ["name", "description", "campaign_identifier", "starts_at", "ends_at", "budget"]

/** The same moment as a clock in Belgium shows it, so a day is a day of the calendar there. */
const zone = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Brussels", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
const onTheClock = (at) => {
  const p = Object.fromEntries(zone.formatToParts(new Date(at)).map((x) => [x.type, Number(x.value)]))
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
}

export function promotionShop({ max = 30, days = 31, onChange = true, inTurn = true, exact = false, exactSums = exact, exactDays = exact, busy = 0, down = false, now = Date.now() } = {}) {
  const at = typeof now === "number" ? now : new Date(now).getTime()
  const promotions = [], campaigns = [], calls = []
  const tokens = { fresh: "token-fresh", market: "token-market", platform: "token-platform" }
  const channels = { fresh: "sc_fresh", market: "sc_market" }
  const ids = { members: "cusgroup_members", products: ["prod_one", "prod_two"] }
  const WHO = {
    [tokens.fresh]: { as: "fresh", team: "brand", brand: "fresh", channel: channels.fresh },
    [tokens.market]: { as: "market", team: "brand", brand: "market", channel: channels.market },
    [tokens.platform]: { as: "platform", team: "promotions-pricing" },
  }
  let made = 0, stillBusy = busy, queue = Promise.resolve()

  const answer = (status, json) => ({ status, json })
  const refuse = (message) => answer(400, { type: "not_allowed", message })
  const invalid = (message) => answer(400, { type: "invalid_data", message })
  const unknownIn = (body, known) => { const odd = Object.keys(body).filter((k) => !known.includes(k)); return odd.length ? `Invalid request: Unrecognized fields: '${odd.join(", ")}'` : null }
  const time = (date) => new Date(date).getTime()
  const copy = (value) => JSON.parse(JSON.stringify(value))

  // ---- The rules, as harbour-rules.ts and promotion-changes.ts in the shop hold them ----
  const percentageError = (method) => {
    if (method.type && method.type !== "percentage") return `A promotion gives a percentage. A ${method.type} discount could go past the limit of ${max}%, so it is not allowed.`
    if (method.type === "percentage" && Number(method.value) > max) return `A promotion may give at most ${max}% (asked: ${method.value}%).`
    return null
  }
  const campaignWindowError = (starts, ends) => {
    if (!starts || !ends) return "A campaign needs a start and an end date."
    const length = (exactDays ? onTheClock(ends) - onTheClock(starts) : time(ends) - time(starts)) / DAY
    if (!(length > 0)) return "A campaign must end after it starts."
    return length > days ? `A campaign may run at most ${days} days (asked: ${Math.ceil(length)}).` : null
  }
  /** Only a rule that says "one of these" narrows what a promotion reaches. */
  const valuesOf = (rules, attribute) => {
    const rule = (rules ?? []).find((r) => r?.attribute === attribute && ["in", "eq"].includes(r.operator ?? "in"))
    return rule ? [rule.values].flat().map((v) => (typeof v === "string" ? v : v?.value)).filter((v) => typeof v === "string") : null
  }
  const meet = (a, b) => a === null || b === null || a.some((v) => b.includes(v))
  const campaignOf = (promotion) => campaigns.find((c) => c.id === promotion.campaign_id) ?? null
  const reachOf = (promotion, campaign) => {
    const method = promotion?.application_method ?? {}
    if (method.type !== "percentage" || !(Number(method.value) > 0)) return null
    return {
      channels: valuesOf(promotion.rules, "sales_channel_id"), groups: valuesOf(promotion.rules, "customer.groups.id"), products: valuesOf(method.target_rules, "items.product.id"),
      from: campaign?.starts_at ? time(campaign.starts_at) : -Infinity, to: campaign?.ends_at ? time(campaign.ends_at) : Infinity,
      value: Number(method.value), code: String(promotion.code ?? ""),
    }
  }
  const isOn = (promotion) => promotion.status === "active"
  const reach = (promotion) => reachOf(promotion, campaignOf(promotion))
  /** What is running or still to come, without the promotions that are being changed. */
  const runningNextTo = (...changed) => promotions.filter(isOn).filter((p) => !changed.some((c) => c.id && c.id === p.id)).map(reach).filter((r) => !!r && r.to >= at)
  const togetherError = (fresh, running) => {
    const others = running.filter((o) => fresh.from <= o.to && o.from <= fresh.to && meet(fresh.channels, o.channels) && meet(fresh.groups, o.groups) && meet(fresh.products, o.products))
    const sum = exactSums
      ? (Math.round(fresh.value * 100) + others.reduce((n, o) => n + Math.round(o.value * 100), 0)) / 100
      : fresh.value + others.reduce((n, o) => n + o.value, 0)
    if (!others.length || sum <= max) return null
    return `Together with ${others.length === 1 ? "a promotion" : `${others.length} promotions`} that can apply to the same products for the same customers in that period (${others.map((o) => `${o.code}: ${o.value}%`).slice(0, 6).join(", ")}), this would give ${sum}%. Promotions together may give at most ${max}%.`
  }
  /** Only its height went down: it reaches nobody and nothing it did not reach before. */
  const onlyLess = (before, after) => {
    const was = reach(before), is = reach(after)
    if (!isOn(before) || !was || !is || is.value > was.value) return false
    const where = ({ channels, groups, products, from, to }) => JSON.stringify([channels, groups, products, String(from), String(to)])
    return where(was) === where(is)
  }
  const promotionChangeError = (before, after) => {
    const was = before.application_method ?? {}, is = after.application_method ?? {}
    const turnedOn = isOn(after) && !isOn(before)
    if (turnedOn || is.type !== was.type || Number(is.value) !== Number(was.value)) {
      const wrong = percentageError(is)
      if (wrong) return wrong
    }
    if (!isOn(after)) return null
    if (turnedOn || (after.campaign_id ?? null) !== (before.campaign_id ?? null)) {
      const campaign = campaignOf(after)
      if (!campaign) return NEEDS_CAMPAIGN
      const wrong = campaignWindowError(campaign.starts_at, campaign.ends_at)
      if (wrong) return wrong
    }
    if (onlyLess(before, after)) return null
    const fresh = reach(after)
    return fresh ? togetherError(fresh, runningNextTo(after)) : null
  }
  const campaignChangeError = (before, after) => {
    const same = (a, b) => (a && b ? time(a) === time(b) : !a && !b)
    if (same(before.starts_at, after.starts_at) && same(before.ends_at, after.ends_at)) return null
    if (before.starts_at && time(before.starts_at) <= at && !same(before.starts_at, after.starts_at)) return "A campaign that has started keeps its start date."
    const shorter = before.starts_at && before.ends_at && after.starts_at && after.ends_at
      && time(after.starts_at) >= time(before.starts_at) && time(after.ends_at) <= time(before.ends_at) && time(after.ends_at) > time(after.starts_at)
    if (shorter) return null
    const wrong = campaignWindowError(after.starts_at, after.ends_at)
    if (wrong) return wrong
    for (const promotion of promotions.filter(isOn).filter((p) => p.campaign_id === before.id)) {
      const fresh = reachOf(promotion, after)
      const together = fresh ? togetherError(fresh, runningNextTo(promotion)) : null
      if (together) return together
    }
    return null
  }

  // ---- One call at a time: what a call looks at is what the call before it left ----
  const moment = () => new Promise((resolve) => setTimeout(resolve, 2))
  /** `check` says what is wrong, or null; `keep` does it and answers. A shop that takes no turns looks, and keeps a moment later. */
  function turn(check, keep) {
    if (stillBusy > 0) { stillBusy--; return answer(409, { type: "conflict", message: "Other changes to promotions are still being made. Try again in a moment." }) }
    const go = async () => {
      const wrong = check()
      if (wrong) return refuse(wrong)
      await moment()
      return keep()
    }
    if (!inTurn) return go()
    const mine = queue.then(go)
    queue = mine.then(() => {}, () => {})
    return mine
  }
  const shown = (promotion) => copy({ ...promotion, campaign: campaignOf(promotion) })

  function make(who, body) {
    const odd = unknownIn(body, MADE)
    if (odd) return invalid(odd)
    const method = body.application_method ?? {}
    if (method.value !== undefined && typeof method.value !== "number") return invalid(`Invalid request: Expected type: 'number' for field 'application_method, value', got: '${method.value}'`)
    const wrong = percentageError(method)
    if (wrong) return refuse(wrong)
    if (!body.campaign_id && !body.campaign) return refuse(NEEDS_CAMPAIGN)
    if (body.campaign) {
      const window = campaignWindowError(body.campaign.starts_at, body.campaign.ends_at)
      if (window) return refuse(window)
    }
    if (who.team === "brand") {
      const rule = (body.rules ?? []).find((r) => r.attribute === "sales_channel_id")
      const values = rule ? [rule.values].flat() : []
      if (!(rule && ["in", "eq"].includes(rule.operator) && values.length === 1 && values[0] === who.channel)) return refuse(`A brand team may only create promotions for its own brand (${who.brand}).`)
    }
    return turn(() => {
      if (body.status && body.status !== "active") return null
      const fresh = reachOf(body, body.campaign ?? campaigns.find((c) => c.id === body.campaign_id))
      return fresh ? togetherError(fresh, runningNextTo()) : null
    }, () => {
      const { campaign, ...rest } = copy(body)
      let campaign_id = rest.campaign_id ?? null
      if (campaign) { campaign_id = `camp_${++made}`; campaigns.push({ id: campaign_id, ...campaign }) }
      const promotion = { id: `promo_${++made}`, status: "draft", ...rest, campaign_id }
      promotions.push(promotion)
      return answer(200, { promotion: shown(promotion) })
    })
  }

  function change(id, body) {
    const odd = unknownIn(body, CHANGED)
    if (odd) return invalid(odd)
    return turn(() => {
      const before = promotions.find((p) => p.id === id)
      // What is not there is left to the shop's own answer, and so is a shop that holds its rules only on making.
      if (!before || !onChange) return null
      const after = { ...before, status: body.status ?? before.status, application_method: { ...before.application_method, type: body.application_method?.type ?? before.application_method?.type, value: body.application_method?.value ?? before.application_method?.value } }
      if (body.campaign_id !== undefined) after.campaign_id = body.campaign_id
      return promotionChangeError(before, after)
    }, () => {
      const promotion = promotions.find((p) => p.id === id)
      if (!promotion) return answer(404, { type: "not_found", message: `Promotion id not found: ${id}` })
      const { application_method, ...rest } = copy(body)
      Object.assign(promotion, rest, application_method ? { application_method: { ...promotion.application_method, ...application_method } } : {})
      return answer(200, { promotion: shown(promotion) })
    })
  }

  function changeCampaign(id, body) {
    const odd = unknownIn(body, DATES)
    if (odd) return invalid(odd)
    return turn(() => {
      const before = campaigns.find((c) => c.id === id)
      if (!before || !onChange) return null
      return campaignChangeError(before, { ...before, starts_at: body.starts_at === undefined ? before.starts_at : body.starts_at, ends_at: body.ends_at === undefined ? before.ends_at : body.ends_at })
    }, () => {
      const campaign = campaigns.find((c) => c.id === id)
      if (!campaign) return answer(404, { type: "not_found", message: `Campaign with id: ${id} was not found` })
      Object.assign(campaign, copy(body))
      return answer(200, { campaign: copy(campaign) })
    })
  }

  function removeCampaign(id) {
    return turn(() => {
      const left = promotions.filter(isOn).filter((p) => p.campaign_id === id)
      const [one, it] = left.length === 1 ? ["a promotion that is", "it"] : ["promotions that are", "them"]
      return left.length ? `This campaign still has ${one} on (${left.map((p) => p.code).slice(0, 6).join(", ")}). Remove ${it} or turn ${it} off first.` : null
    }, () => {
      const i = campaigns.findIndex((c) => c.id === id)
      if (i >= 0) campaigns.splice(i, 1)
      return answer(200, { id, object: "campaign", deleted: true })
    })
  }

  async function admin(token, method, path, body) {
    const who = WHO[token]
    calls.push({ as: who?.as ?? null, method, path, ...(body === undefined ? {} : { body: copy(body) }) })
    if (down) return answer(502, null)
    if (!who) return answer(401, { type: "unauthorized", message: "Unauthorized" })
    const [, what, id, more] = path.split("?")[0].match(/^\/admin\/(promotions|campaigns)(?:\/([^/]+))?(\/.*)?$/) ?? []
    // Team rights: a brand team may look and make, and only Promotions & Pricing may change or remove.
    const mayChange = who.team === "promotions-pricing"
    if (!what || (!mayChange && !((method === "GET" && !more) || (method === "POST" && !id)))) return answer(403, { type: "forbidden", message: `Not allowed for team "${who.team}": ${method} ${path.split("?")[0]}` })
    // The calls on a promotion's own rules are not stood in for.
    if (more) return answer(404, { type: "not_found", message: `Cannot ${method} ${path}` })
    if (method === "GET" && !id) {
      return what === "promotions"
        ? answer(200, { promotions: promotions.map(shown), count: promotions.length })
        : answer(200, { campaigns: campaigns.map((c) => ({ ...copy(c), promotions: promotions.filter((p) => p.campaign_id === c.id).map((p) => ({ id: p.id })) })), count: campaigns.length })
    }
    if (what === "promotions") {
      if (method === "POST") return id ? change(id, body ?? {}) : make(who, body ?? {})
      if (method === "DELETE") {
        const i = promotions.findIndex((p) => p.id === id)
        if (i >= 0) promotions.splice(i, 1)
        return answer(200, { id, object: "promotion", deleted: true })
      }
    }
    if (what === "campaigns" && id) {
      if (method === "POST") return changeCampaign(id, body ?? {})
      if (method === "DELETE") return removeCampaign(id)
    }
    return answer(404, { type: "not_found", message: `Cannot ${method} ${path}` })
  }

  return { admin, promotions, campaigns, tokens, channels, ids, calls }
}
