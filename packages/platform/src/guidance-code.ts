/**
 * Guidance codes (Study Guidance §2.2, Control §2.6): the first 12 lowercase
 * hexadecimal digits of the SHA-256 of the given parts joined by line feeds.
 * Codes derive from the bundled guidance text, so a host obtains one only
 * with the guidance, and nothing is stored.
 */
export async function guidanceCode(...parts: string[]): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(parts.join('\n')),
  );
  return [...new Uint8Array(digest).slice(0, 6)]
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}
