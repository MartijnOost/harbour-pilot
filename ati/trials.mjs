/**
 * The QA agent's trial promotions, and how they leave the shop again.
 *
 * On 29 Dec 2026 the shop restarted for a deploy while the QA agent was tidying up. The shop still answered on one
 * connection and refused the next, so two trial promotions stayed and their campaigns went. A promotion without a
 * campaign has no end date: it counted against every promotion of Harbour Fresh, and twelve checks failed for a day.
 * So a campaign goes only when its promotion is gone, a call the shop did not answer is made again until the shop
 * is back, and every run begins by removing what an earlier run could not.
 */
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Codes and campaign names only the QA agent gives: a kind, the time in letters and digits, a number. */
const CODE = /^(EXAMPLE|TESTER|EXPLORE)-[0-9A-Z]{8}-\d+$/
const CAMPAIGN = /^(example-\d{13}-\d+|tester-(long-)?\d{13}(-\d+)?|explore-[0-9a-z]{8}-\d+)$/
export const isTrial = (promotion) => CODE.test(promotion?.code ?? "")

/**
 * The shop makes and changes promotions and campaigns one call at a time (since 30 Dec 2026). A call that waited
 * too long for its turn is answered 409: that says nothing about the request, and asking again is right.
 */
export const BUSY = [408, 409, 429]

/** The same call again while the shop says it is busy. Resolves to the last answer. */
export const patient = (admin, { tries = 4, pause = 3000 } = {}) => async (...call) => {
  let answer
  for (let i = 0; i < Math.max(1, tries); i++) {
    if (i) await wait(pause)
    answer = await admin(...call)
    if (!BUSY.includes(answer?.status)) break
  }
  return answer
}

/** Removes one thing. Resolves to true when it is gone. No answer, a busy shop, or an error of the shop itself, is tried again. */
async function gone(admin, token, path, { tries = 25, pause = 5000 } = {}) {
  for (let i = 0; i < tries; i++) {
    if (i) await wait(pause)
    const status = await admin(token, "DELETE", path).then((r) => r.status, () => 0)
    if ((status >= 200 && status < 300) || status === 404) return true
    if (status > 0 && status < 500 && !BUSY.includes(status)) return false // the shop refuses it: asking again changes nothing
  }
  return false
}

/** Removes a trial promotion and then its campaign. While the promotion is there its campaign stays, so it still ends. */
export async function removeTrial(admin, token, promotion, again) {
  if (!(await gone(admin, token, `/admin/promotions/${promotion.id}`, again))) return false
  const campaign = promotion.campaign_id ?? promotion.campaign?.id
  return campaign ? gone(admin, token, `/admin/campaigns/${campaign}`, again) : true
}

/** Removes what an earlier run left behind. Resolves to the codes of the promotions it removed. */
export async function removeLeftOver(admin, token, again) {
  const all = async (what, fields) => {
    const out = []
    for (;;) {
      const r = await admin(token, "GET", `/admin/${what}?limit=200&offset=${out.length}&fields=${fields}`)
      const page = r.json?.[what] ?? []
      out.push(...page)
      if (page.length < 200) return out
    }
  }
  const removed = []
  for (const p of (await all("promotions", "id,code,campaign_id")).filter(isTrial)) if (await removeTrial(admin, token, p, again)) removed.push(p.code)
  // A campaign can stay behind by itself. One that still holds a promotion is left alone.
  for (const c of await all("campaigns", "id,campaign_identifier,promotions.id")) {
    if (CAMPAIGN.test(c.campaign_identifier ?? "") && !(c.promotions ?? []).length) await gone(admin, token, `/admin/campaigns/${c.id}`, again)
  }
  return removed
}
