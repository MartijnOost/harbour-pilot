/**
 * What a request in plain words says about the discount and the period. Code reads both, because
 * money and dates have to be exact.
 *
 * One rule for everything here: read it exactly, or ask. When the words can mean two things, or say
 * something this file cannot place, the answer is a question to the one who asked. On 30 December 2026
 * an outside agent asked to let members "pay 70% of the normal price" and code made it 70% off; "for
 * 32 days starting 2 Jan" started the same day. Both were a guess that looked like an answer.
 */
const TZ = "Europe/Amsterdam"

// ---- Days ------------------------------------------------------------------

function localParts(date) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short",
    }).formatToParts(date).map((p) => [p.type, p.value])
  )
  return { ymd: `${parts.year}-${parts.month}-${parts.day}`, weekday: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(parts.weekday) }
}

function offsetFor(ymd) {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: TZ, timeZoneName: "longOffset" })
    .formatToParts(new Date(`${ymd}T12:00:00Z`)).find((p) => p.type === "timeZoneName").value
  return name.replace("GMT", "") || "+00:00"
}

function addDays(ymd, n) {
  const d = new Date(`${ymd}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

const startOf = (ymd) => `${ymd}T00:00:00${offsetFor(ymd)}`
const endOf = (ymd) => `${ymd}T23:59:59${offsetFor(ymd)}`
/** Monday is 0. */
const weekdayOf = (ymd) => (new Date(`${ymd}T12:00:00Z`).getUTCDay() + 6) % 7
const make = (y, m, d) => {
  const ymd = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`
  const t = new Date(`${ymd}T12:00:00Z`)
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === ymd ? ymd : null
}
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
/** A day in full, for people: 11 January 2027. */
export const inFull = (ymd) => `${Number(ymd.slice(8, 10))} ${MONTH_NAMES[Number(ymd.slice(5, 7)) - 1]} ${ymd.slice(0, 4)}`
/** Today in the shop's own time zone. */
export const todayOf = (now = new Date()) => localParts(now).ymd

// ---- The discount ------------------------------------------------------------

const PCT = "(\\d+(?:[.,]\\d+)?)\\s?(?:%|percent\\b|procent\\b|pct\\b)"
const LESS = "(?:off|discount|korting|reduction|rebate|cheaper|less|lower|goedkoper|minder|lager|sale|promotions?|deal|cut|markdown|af|eraf)"
const PRICE = "(?:price|prices|prijs|prijzen|amount|bedrag|total|totaal|cost|costs|normal|regular|usual|original|normale|gewone|what\\b)"
const HOW_MUCH = "How much discount, as a percentage?"

/**
 * The percentage of the discount. Returns { value } or { value: null, question }.
 * What customers pay is turned around: "pay 70%" is 30% off, and `pays` says that it was.
 */
export function readPercentage(text) {
  const t = String(text ?? "").toLowerCase()
  // "20-30% off", "10% to 15%", "20 or 30%": a range is not one discount.
  const range = t.match(new RegExp(`(?<![\\d.,/-])(\\d{1,3})\\s?(?:%|percent|procent)?\\s?(?:-|–|to|tot|or|of|à)\\s?${PCT}`))
    ?? t.match(new RegExp(`\\b(?:between|tussen) (\\d{1,3})\\s?(?:%|percent|procent)?\\s(?:and|en) ${PCT}`))
  if (range) return { value: null, question: `${HOW_MUCH} I read ${range[1]}% and ${range[2]}%, and it has to be one number.` }
  const found = [...t.matchAll(new RegExp(`(?<![\\d.,])${PCT}`, "g"))].map((m) => {
    const n = Number(m[1].replace(",", "."))
    const before = t.slice(0, m.index), after = t.slice(m.index + m[0].length)
    // The price is what it is a share of, or goes down to. "30% of the price off" is a discount all the same.
    const ofPrice = new RegExp(`^\\s*(?:of|van)\\s+(?:(?:the|their|its|our|de|het|hun|that)\\s+)?(?:\\w+\\s+)?${PRICE}`).test(after) && !new RegExp(`^[^.,;:]{0,45}\\b${LESS}\\b`).test(after)
    const less = new RegExp(`^\\s*(?:[a-zà-ÿ-]+\\s+){0,2}${LESS}\\b`).test(after)
    const paid = /\b(?:pay|pays|paying|betaal|betaalt|betalen|charge|charged|charging|reken|rekenen)(?:\s+(?:only|just|them|members|everyone|customers|for|at|slechts|maar|nog|leden|iedereen)){0,3}\s*$/.test(before)
      || /\b(?:prices?|prijs|prijzen)(?:\s+\w+){0,2}\s+(?:to|at|naar|op|tot)\s*$/.test(before)
    if (!less && (ofPrice || paid)) return { kind: "pays", off: Math.round((100 - n) * 100) / 100 }
    const named = less
      || /\b(?:discount|korting|reduction|rebate)(?:\s+(?:for|to|voor|aan)\s+(?:our\s+|onze\s+)?\w+)?(?:\s+(?:of|van|to|naar|at|is|with|met|:))?\s*:?\s*$/.test(before)
      || /\b(?:lower|reduce|cut|drop|verlaag)(?:\s+\w+){0,3}\s+(?:by|with|met)\s*$/.test(before)
      // "20% off, no, make it 15%": the correction is a second discount, and two are a question.
      || /\b(?:make (?:it|that)|rather|instead|actually|or|liever|maak er|maak het)\s*$/.test(before)
    return { kind: named ? "off" : "bare", off: n }
  })
  // A figure that is named as the discount goes before one that only stands in the text ("target 55% retention").
  const named = found.filter((f) => f.kind !== "bare")
  const values = [...new Set((named.length ? named : found).map((f) => f.off))]
  if (!values.length) return { value: null, question: HOW_MUCH }
  if (values.length > 1) return { value: null, question: `${HOW_MUCH} I read more than one: ${values.map((v) => `${v}%`).join(" and ")}. One request can hold one discount.` }
  if (!(values[0] > 0 && values[0] <= 100)) return { value: null, question: HOW_MUCH }
  const paid = named.length > 0 && named.every((f) => f.kind === "pays")
  return { value: values[0], ...(paid ? { pays: Math.round((100 - values[0]) * 100) / 100 } : {}) }
}

// ---- The period ----------------------------------------------------------------

const MONTHS = [
  "jan(?:uary|uari)?", "feb(?:ruary|ruari)?", "mar(?:ch)?|maart|mrt", "apr(?:il)?", "may|mei", "june?|juni", "july?|juli",
  "aug(?:ust|ustus)?", "sept?(?:ember)?", "o[ck]t(?:ober)?", "nov(?:ember)?", "dec(?:ember)?",
]
const MONTH = `(${MONTHS.join("|")})\\b\\.?`
const monthOf = (word) => MONTHS.findIndex((m) => new RegExp(`^(?:${m})$`).test(word)) + 1
const DAY = "(\\d{1,2})(?:st|nd|rd|th|e|ste|de)?"
// A number that counts something else is no day: "January 5% off".
const NO_COUNT = "(?![\\d:]|[.,]\\d|\\s?(?:%|percent|procent|pct|euro?s?\\b|days?\\b|dagen\\b|dag\\b|weeks?\\b|weken\\b))"
const YEAR = "(?:,?\\s*(20\\d\\d)\\b)?"
const FREE = "(?<![\\d€$.,/-]|[a-z]-?)"
const TO = "(?:-|–|—|\\.\\.|up to and including|up until|up to|until|till|til|to|through|thru|tot en met|tot|t/m)"
const AND = "(?:and|en|&)"
const WEEKDAYS = ["mon(?:day)?|maandag", "tue(?:s|sday)?|dinsdag", "wed(?:nesday)?|woensdag", "thu(?:r|rs|rsday)?|donderdag", "fri(?:day)?|vrijdag", "sat(?:urday)?|zaterdag", "sun(?:day)?|zondag"]
const WEEKDAY = `(?:${WEEKDAYS.join("|")})`
const NUMBERS = { a: 1, an: 1, one: 1, een: 1, "één": 1, two: 2, twee: 2, three: 3, drie: 3, four: 4, vier: 4, five: 5, vijf: 5, six: 6, zes: 6, seven: 7, zeven: 7, ten: 10, tien: 10 }

const WHEN = "From when until when?"
const ask = (more = "") => ({ period: null, question: more ? `${WHEN} ${more}` : WHEN })

/** Every day the text names, in order: { at, end, days: [{ y, m, d }], join }. `bad` when one cannot be read. */
function datesIn(t) {
  let rest = t, bad = null
  const found = []
  const take = (pattern, read) => {
    rest = rest.replace(new RegExp(pattern, "g"), (...m) => {
      const at = m.at(-2), r = read(m)
      if (!r) return m[0]
      found.push({ at, end: at + m[0].length, ...r })
      return "\u0000".repeat(m[0].length)
    })
  }
  const num = (v) => (v == null ? undefined : Number(v))
  take(`${FREE}(20\\d\\d)-(\\d\\d)-(\\d\\d)(?!\\d)`, (m) => ({ days: [{ y: num(m[1]), m: num(m[2]), d: num(m[3]) }] }))
  // 11-01-2027 and 01/11/2027. Which comes first, day or month, shows only when one of them is above 12.
  const numeric = `${FREE}(\\d{1,2})([-/.])(\\d{1,2})\\2(20\\d\\d)(?!\\d)`
  const all = [...rest.matchAll(new RegExp(numeric, "g"))].map((m) => [num(m[1]), num(m[3])])
  const dayFirst = all.some(([a]) => a > 12), monthFirst = all.some(([, b]) => b > 12)
  if (all.length && ((dayFirst && monthFirst) || (!dayFirst && !monthFirst && all.some(([a, b]) => a !== b)))) bad = "I cannot tell the day from the month. Write the month as a word, for example 11 January 2027."
  take(numeric, (m) => ({ days: [monthFirst ? { y: num(m[4]), m: num(m[1]), d: num(m[3]) } : { y: num(m[4]), m: num(m[3]), d: num(m[1]) }] }))
  // 11-17 January, 9 and 10 January 2027; January 11 to 17.
  const pair = (sep) => (AND_ONLY.test(sep.trim()) ? "and" : "to")
  take(`${FREE}${DAY}\\s*(${TO}|${AND})\\s*(?:the\\s+)?${DAY}\\s+(?:of\\s+)?${MONTH}${YEAR}`, (m) => ({ join: pair(m[2]), days: [{ m: monthOf(m[4]), d: num(m[1]), y: num(m[5]) }, { m: monthOf(m[4]), d: num(m[3]), y: num(m[5]) }] }))
  take(`\\b${MONTH}\\s*(?:the\\s+)?${DAY}\\s*(${TO}|${AND})\\s*(?:the\\s+)?${DAY}${NO_COUNT}(?!\\s+(?:of\\s+)?${MONTH})${YEAR}`, (m) => ({ join: pair(m[3]), days: [{ m: monthOf(m[1]), d: num(m[2]), y: num(m.at(-3)) }, { m: monthOf(m[1]), d: num(m[4]), y: num(m.at(-3)) }] }))
  take(`${FREE}${DAY}\\s+(?:of\\s+)?${MONTH}${YEAR}`, (m) => ({ days: [{ d: num(m[1]), m: monthOf(m[2]), y: num(m[3]) }] }))
  take(`\\b${MONTH}\\s*(?:the\\s+)?${DAY}${NO_COUNT}${YEAR}`, (m) => ({ days: [{ m: monthOf(m[1]), d: num(m[2]), y: num(m[3]) }] }))
  // A named weekday belongs to the day behind it, and has to agree with it.
  for (const f of found) {
    const w = t.slice(0, f.at).match(new RegExp(`\\b(${WEEKDAY})\\.?,?\\s*(?:the\\s+)?$`))
    if (w) { f.weekday = WEEKDAYS.findIndex((d) => new RegExp(`^(?:${d})$`).test(w[1])); f.at = w.index }
  }
  return { found: found.sort((a, b) => a.at - b.at), rest, bad }
}
const AND_ONLY = new RegExp(`^${AND}$`)

const STARTS = /\b(?:from|starting|starts?|beginning|begins?|as of|as from|since|vanaf|van|ingaand|met ingang van|startend)(?:\s+(?:on|op|at|the))?\s*:?\s*$/
const ENDS = new RegExp(`(?:\\b(?:until|till|til|to|through|thru|by|before|after|tot|tot en met|voor|na|ends?|ending)|t/m)(?:\\s+(?:on|op|the))?\\s*:?\\s*$`)
const JOINS = new RegExp(`^[\\s,(]*(?:${TO}|(?:${AND}\\s+)?(?:it\\s+)?(?:ends?|ending|finishing|finishes|eindigt|eindigend)(?:\\s+(?:on|op))?)\\s*:?\\s*(?:the\\s+)?$`)

/**
 * The period a request names, in whole days, first and last day included.
 * Returns { period: { starts_at, ends_at, label } } or { period: null, question }.
 */
export function readPeriod(text, now = new Date()) {
  const { ymd: today, weekday } = localParts(now)
  const t = String(text ?? "").toLowerCase()
    // The end of a day as an end, and the start of a day as a start, are whole days. Midnight as an end is not:
    // "until 17 January 00:00" leaves the 17th out, and stays standing for the question below.
    .replace(/(20\d\d-\d\d-\d\d)t(\d\d:\d\d)(?::\d\d(?:\.\d+)?)?(?:z|[+-]\d\d:?\d\d)?/g, "$1 $2")
    .replace(/,?\s*(?:\bat |\bom )?\b(?:23:59(?::59)?|24:00)\b/g, "")
    .replace(new RegExp(`,?\\s*(?:\\bat |\\bom )?\\b00:00(?::00)?(?=[\\s,]*(?:${TO}|${AND})[\\s\\d])`, "g"), "")
  const whole = (from, to, label) => {
    if (to < from) return ask("The end comes before the start.")
    if (to < today) return ask(`${from === to ? `${inFull(from)} is` : `That period ended on ${inFull(to)}, which is`} in the past.`)
    return { period: { starts_at: startOf(from), ends_at: endOf(to), label: label ?? (from === to ? inFull(from) : `${inFull(from)} up to and including ${inFull(to)}`) } }
  }

  // Any other hour cannot be kept.
  if (/\b\d{1,2}:\d\d\b|\b\d{1,2}\s?(?:am|pm|uur|o'clock)\b|\b(?:for|voor) \d+ (?:hours?|uren)\b/.test(t)) return ask("A promotion runs for whole days, so I need the first and the last day.")

  const { found, rest: unread, bad } = datesIn(t)
  if (bad) return ask(bad)

  // Phrases. What is said about last week is not the period.
  let left = unread.replace(/\b(?:last|past|previous|vorige?|afgelopen) (?:week|weekend)\b/g, (m) => "\u0000".repeat(m.length))
  if (/\bweek(?:end)? after (?:next|this|that|the)\b|\bna volgende? week/.test(left)) return ask("Give the first and the last day.")
  if (/\b(?:every|each|elke?|iedere?|except|excluding|behalve|not|niet|before|after|by|until|till|to|through|tot)(?: this| the| dit| het| deze| next| volgende?)? week(?:end)?\b/.test(left)) return ask("Give the first and the last day.")
  if (/\b(?:from|starting|beginning|vanaf|as of|since)(?: this| the| dit| het| deze| next| volgende?)? week(?:end)?\b/.test(left)) return ask("I read a start and no end.")
  const phrases = []
  const phrase = (pattern, read) => { left = left.replace(pattern, (...m) => { const r = read(m); if (r) phrases.push(r); return "\u0000".repeat(m[0].length) }) }
  // "The week of 11 January", "the weekend of 9 January": the date says which one.
  for (const f of found) {
    const m = t.slice(0, f.at).match(/\bweek(end)? (?:of|van)(?: the)?\s*$/)
    if (!m || f.days.length > 1) continue
    f.week = m[1] ? "weekend" : "week"
    left = `${left.slice(0, m.index)}${"\u0000".repeat(m[0].length)}${left.slice(m.index + m[0].length)}`
  }
  const sat = addDays(today, 5 - weekday) // on a Saturday or Sunday: the weekend we are in
  const mon = addDays(today, 7 - weekday)
  phrase(/\b(?:next|volgend) weekend\b/g, () => [addDays(sat, 7), addDays(sat, 8), "next weekend"])
  phrase(/\b(?:this |dit )?weekend\b/g, () => [sat, addDays(sat, 1), "this weekend"])
  phrase(/\b(?:next|volgende) week\b/g, () => [mon, addDays(mon, 6), "next week"])
  phrase(/\b(?:this|deze) week\b/g, () => [today, addDays(today, 6 - weekday), "this week"])
  let weekUnclear = false
  const isoWeek = (y, n) => { const first = make(y, 1, 4); const from = addDays(first, -weekdayOf(first) + (n - 1) * 7); return n >= 1 && addDays(from, 3).slice(0, 4) === String(y) ? from : null }
  phrase(/\b(20\d\d)-?w(\d\d)\b|\bweek (\d{1,2})\b(?!\s?(?:%|percent|procent))(?:\s*(?:of|in|van)?\s*(20\d\d)\b|(\s*(?:of|in|van)\s))?/g, (m) => {
    const n = Number(m[2] ?? m[3]), y = m[1] ?? m[4], year = Number(today.slice(0, 4))
    const from = m[5] ? null : y ? isoWeek(Number(y), n) : [year, year + 1].map((v) => isoWeek(v, n)).find((v) => v && addDays(v, 6) >= today)
    if (!from) weekUnclear = true
    return from && [from, addDays(from, 6)]
  })
  if (weekUnclear) return ask("I cannot tell which week is meant.")

  // Today and tomorrow are days too. "Can you do this today?" is not the period when another one is named.
  for (const m of left.matchAll(/\b(today|vandaag|tomorrow|morgen)\b/g)) {
    const ymd = /^(?:tod|van)/.test(m[1]) ? today : addDays(today, 1)
    found.push({ at: m.index, end: m.index + m[0].length, relative: ymd === today ? "today" : "tomorrow", days: [{ y: Number(ymd.slice(0, 4)), m: Number(ymd.slice(5, 7)), d: Number(ymd.slice(8, 10)) }] })
  }
  found.sort((a, b) => a.at - b.at)
  // "Today, Saturday 19 December": the same day said twice is one day.
  for (let i = found.length - 2; i >= 0; i--) {
    const [a, b] = [found[i], found[i + 1]]
    if (!a.relative || b.relative || b.days.length > 1 || !/^[\s,(]*(?:the\s+)?$/.test(t.slice(a.end, b.at))) continue
    if (a.days[0].m === b.days[0].m && a.days[0].d === b.days[0].d && (b.days[0].y ?? a.days[0].y) === a.days[0].y) found.splice(i, 2, { ...b, at: a.at, days: a.days })
  }
  const starts = (f) => STARTS.test(t.slice(0, f.at)), ends = (f) => ENDS.test(t.slice(0, f.at))
  const joined = (a, b) => JOINS.test(t.slice(a.end, b.at))
  const others = found.some((f) => !f.relative) || phrases.length
  let dates = found.filter((f, i) => !f.relative || !others || starts(f) || ends(f) || (found[i + 1] && joined(f, found[i + 1])) || (found[i - 1] && joined(found[i - 1], f)))

  // How long: "for 5 days", "for two weeks", "32 days starting 2 Jan".
  const lengths = [...left.matchAll(/(?:\b(for|voor|gedurende|during)(?: (?:the next|a period of|a total of|de komende))? )?\b(\d{1,3}|a|an|one|een|één|two|twee|three|drie|four|vier|five|vijf|six|zes|seven|zeven|ten|tien)[ -](days?|dagen|dag|weeks?|weken)\b(\s*,?\s*(?:from|starting|beginning|as of|vanaf))?/g)]
    .filter((m) => m[1] || m[4]).map((m) => (NUMBERS[m[2]] ?? Number(m[2])) * (/^w/.test(m[3]) ? 7 : 1))
  if (lengths.length > 1) return ask("I read more than one length, and one request can hold one period.")
  if (lengths[0] === 0) return ask()

  // A weekday without its date says something about the period that nothing here can place.
  let loose = left
  for (const f of found) loose = `${loose.slice(0, f.at)}${"\u0000".repeat(f.end - f.at)}${loose.slice(f.end)}`
  if (new RegExp(`\\b(?:from|until|till|to|through|starting|on|between|next|this|vanaf|van|tot|op|t/m|tussen)\\s+${WEEKDAY}\\b`).test(loose)) return ask("I read a day of the week. Give the dates.")

  // The days themselves.
  const days = dates.flatMap((f) => f.days.map((d) => ({ ...d, of: f })))
  if (days.length > 2) return ask("I read more than two dates, and one request can hold one period.")
  const year = Number(today.slice(0, 4))
  const day = (d, y) => make(d.y ?? y, d.m, d.d)
  const wrongDay = (list) => list.find(([d, ymd]) => d.of.weekday != null && d === days.find((x) => x.of === d.of) && weekdayOf(ymd) !== d.of.weekday)
  const mismatch = ([, ymd]) => ask(`${inFull(ymd)} is a ${["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][weekdayOf(ymd)]}, so the day and the date do not agree.`)
  const noSuchDay = () => ask("One of the dates does not exist.")
  let span = null

  if (days.length === 2) {
    const [a, b] = days
    const and = a.of === b.of ? a.of.join === "and" : new RegExp(`^\\s*${AND}\\s*$`).test(t.slice(a.of.end, b.of.at))
    const between = /\b(?:between|tussen)\s*$/.test(t.slice(0, a.of.at))
    if (!and && a.of !== b.of && !joined(a.of, b.of)) return ask("I read two dates, and not that the period runs from the one until the other.")
    // Without a year it is the first such period that is not over yet.
    let from, to
    for (const y of a.y ? [a.y] : b.y ? [b.y, b.y - 1] : [year - 1, year, year + 1]) {
      from = day(a, y)
      if (!from) continue
      to = b.y ? day(b) : [y, y + 1].map((v) => day(b, v)).find((v) => v && v >= from)
      if (to && to >= from && (a.y || b.y || to >= today)) break
    }
    if (!from || !to) return a.y && b.y && day(a) && day(b) ? ask("The end comes before the start.") : noSuchDay()
    // "9 and 10 January" is two days in a row; "9 and 20 January" is not a period.
    if (and && !between && addDays(from, 1) !== to) return ask("I read two separate days, and one request can hold one period.")
    const wrong = wrongDay([[a, from], [b, to]])
    if (wrong) return mismatch(wrong)
    if (lengths.length && addDays(from, lengths[0] - 1) !== to) return ask("The dates and the number of days do not agree.")
    span = [from, to]
  } else if (days.length === 1) {
    const [d] = days, f = d.of
    const on = d.y ? day(d) : [year, year + 1].map((y) => day(d, y)).find((v) => v && v >= today)
    if (!on) return noSuchDay()
    const wrong = wrongDay([[d, on]])
    if (wrong) return mismatch(wrong)
    if (f.week === "week") { const from = addDays(on, -weekdayOf(on)); span = [from, addDays(from, 6)] }
    else if (f.week) { const from = addDays(on, 5 - weekdayOf(on)); span = [from, addDays(from, 1)] }
    else if (ends(f)) return ask(`I read an end, ${inFull(on)}, and no start.`)
    else if (lengths.length) span = [on, addDays(on, lengths[0] - 1)]
    else if (starts(f)) return ask(`I read a start, ${inFull(on)}, and no end.`)
    else span = [on, on, f.relative]
    if (lengths.length && f.week) return ask("The week and the number of days do not agree.")
  } else if (lengths.length && !phrases.length) {
    if (/\b(?:starting|beginning|ingaand)\b|\b(?:from|vanaf|as of) (?:the )?(?:\d|now on)/.test(left)) return ask("I read how long, and not from which day.")
    span = [today, addDays(today, lengths[0] - 1), `${lengths[0]} days`]
  }

  // What the phrases say has to be the same period as each other and as the dates.
  if (phrases.length) {
    if (phrases.some((p) => p[0] !== phrases[0][0] || p[1] !== phrases[0][1])) return ask("I read more than one period.")
    if (span && (span[0] !== phrases[0][0] || span[1] !== phrases[0][1])) return ask(`I read ${phrases[0][2] ?? "a week"} and other dates, and they do not agree.`)
    if (!span && lengths.length) return ask("I read a period and a number of days. Give the first and the last day.")
    span = phrases[0]
  }
  return span ? whole(...span) : ask()
}

/** Only the period, or null. */
export const parsePeriod = (text, now = new Date()) => readPeriod(text, now).period
