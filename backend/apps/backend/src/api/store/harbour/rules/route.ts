/**
 * GET /store/harbour/rules
 *
 * The rules the team confirmed as data, and how often the API checked a rule
 * since it started, split by where the rule's value came from: a confirmed
 * rule or a value built into the code. Only public facts leave the API: the
 * rule statements and counts, never a request or who made it.
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { rulesInForce } from "../../../../lib/confirmed-rules"

export async function GET(_req: MedusaRequest, res: MedusaResponse) {
  res.json(rulesInForce())
}
