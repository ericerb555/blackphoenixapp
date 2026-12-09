/**
 * A PDF, by its own first bytes.
 *
 * WHY THIS IS ITS OWN FILE, AND WHY IT IS NOT IN `sniffPhoto` OR `mediaSniff`
 *
 * This check was written inside `quoteAttachments.ts`, with a note saying
 * exactly why it lived there: *"`sniffPhoto` is photos-only on purpose and
 * `mediaSniff` is shared with the media library — widening either would
 * quietly change what a different uploader accepts, which is the opposite of
 * what a narrow module is for. The quote is the only caller that wants
 * documents, so the check lives with it."*
 *
 * That reasoning is right and it still holds. What changed is the last
 * sentence: Eric, 2026-12-08, *"can the recipt also have a photo or an
 * attachent pdf to attach to it"* — so a receipt wants documents too, and
 * there are two callers.
 *
 * So the signature moves to a module of its own rather than into a sniffer
 * other uploaders already call. Nothing's behaviour changes by being near it:
 * a caller that wants documents calls this, and one that does not never
 * learns about PDFs. The objection was to widening a shared sniffer, not to
 * sharing the check.
 *
 * `%PDF-` is the signature, and the version digits that follow are not
 * checked: every PDF since 1.0 starts this way, and refusing an unfamiliar
 * version would reject a valid plan for no safety gain.
 *
 * NEVER THE DECLARED TYPE. A caller can label anything `application/pdf`, so
 * the stored content type comes from these bytes — which is what stops a
 * signed URL being made to serve something else.
 */

/** The five bytes every PDF starts with: `%PDF-`. */
const PDF_SIGNATURE = [0x25, 0x50, 0x44, 0x46, 0x2d];

export function looksLikePdf(b: Uint8Array | null | undefined): boolean {
  if (!b || b.length < PDF_SIGNATURE.length) return false;
  return PDF_SIGNATURE.every((v, i) => b[i] === v);
}
