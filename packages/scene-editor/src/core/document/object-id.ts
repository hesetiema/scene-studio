/**
 * Fresh object ids for cloned objects.
 *
 * Ids are opaque: the document only requires uniqueness, never a format, so a
 * clone must not derive one from its source (that would collide the moment a
 * host clones twice in the same millisecond). `crypto.randomUUID` exists in
 * browsers and in Node 19+; the fallback only serves exotic runtimes and keeps
 * this helper dependency-free.
 */
export function createObjectId(): string {
  const crypto = globalThis.crypto;
  if (typeof crypto?.randomUUID === "function") return crypto.randomUUID();
  return `obj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
