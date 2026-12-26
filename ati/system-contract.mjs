/**
 * Turns any OpenAPI contract into the short form the service explorer reads (the form of system-contract.json).
 * Per operation: what it does, what may be asked, and which fields go in, required ones with a star.
 */
const clip = (v, n) => { const s = String(v ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s }

export function fromOpenApi(spec, { source = `${spec.info?.title ?? "Unknown"} ${spec.info?.version ?? ""}`.trim(), skip = () => false, change = (op) => op, ...more } = {}) {
  const at = (x, seen = 0) => (x?.$ref && seen < 9 ? at(x.$ref.replace(/^#\//, "").split("/").reduce((o, k) => o?.[k.replace(/~1/g, "/").replace(/~0/g, "~")], spec), seen + 1) : x ?? {})
  const shape = (raw, depth = 0) => {
    const s = at(raw)
    if (s.enum) return s.enum.slice(0, 8).join("|")
    if (s.type === "array" || s.items) return `[${shape(s.items, depth + 1)}]`
    const parts = [s, ...(s.allOf ?? []).map((x) => at(x))], props = Object.assign({}, ...parts.map((x) => x.properties ?? {})), must = parts.flatMap((x) => x.required ?? [])
    const names = Object.entries(props).filter(([, v]) => !at(v).readOnly)
    if (!names.length) { const one = (s.oneOf ?? s.anyOf)?.[0]; return one ? shape(one, depth) : [s.type].flat()[0] ?? "object" }
    if (depth > 1) return "{…}"
    return `{${names.map(([k, v]) => { const t = shape(v, depth + 1); return `${k}${must.includes(k) ? "*" : ""}${/^(string|integer|number|boolean|object)$/.test(t) && !t.startsWith("{") ? "" : `: ${t}`}` }).join(", ")}}`
  }
  const operations = {}
  for (const [path, raw] of Object.entries(spec.paths ?? {})) for (const method of ["get", "post", "put", "patch", "delete"]) {
    const op = raw[method]
    if (!op || skip(path, method)) continue
    const query = [...(raw.parameters ?? []), ...(op.parameters ?? [])].map((p) => at(p)).filter((p) => p.in === "query").map((p) => `${p.name}${p.required ? "*" : ""}`)
    const content = at(op.requestBody).content ?? {}, form = !content["application/json"] && content["application/x-www-form-urlencoded"], into = content["application/json"] ?? form
    const does = clip([op.summary, op.description && op.description !== op.summary ? op.description : ""].filter(Boolean).join(". "), 260) || `${method} ${path}`
    ;(operations[path] ??= {})[method] = change({ does, ...(query.length ? { query } : {}), ...(into ? { body: clip(shape(into.schema), 700) } : {}), ...(form ? { form: true } : {}) }, path, method)
  }
  return { source, ...more, operations }
}
