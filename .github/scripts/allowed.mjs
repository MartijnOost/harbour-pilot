// Which files the developer agent's draft pull requests may change. One place, used by the job that opens the
// drafts and by the tests that hold it against every real file it guards.
// The code behind the interface, and for a change request the shop front's own pages. Never the shop's data:
// a person of the team that owns the data says yes to a change there, and the system makes it.
const ALLOWED = /^(backend\/apps\/backend\/src\/(lib|api)\/[A-Za-z0-9_.\/-]+\.(ts|js)|backend\/apps\/storefront\/src\/[A-Za-z0-9_.\/()\[\]@-]+\.(ts|tsx))$/

/** True when a draft may change this file: a path in one of those places, with no step up out of a folder. */
export const mayChange = (file) => typeof file === "string" && ALLOWED.test(file) && !file.split("/").some((part) => part === ".." || part === "." || part === "")
