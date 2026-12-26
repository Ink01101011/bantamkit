/**
 * Whether a model endpoint's or a proxy's URL is one both HTTP libraries read, and read alike (#316
 * J105-PT110). Compiled by crabpot (`_generated/clientaddress.py`), so both runtimes refuse the same
 * addresses before anything is sent. A library's own refusal quotes the URL, or the piece of a password
 * it took for a port; the callers of this file say one sentence that quotes nothing.
 */

/** httpx reads no longer one. */
const MAX_URL_LENGTH = 65536;

/** `a.b.c.d` and its short forms (`127.1`), decimal, as `inet_aton` and WHATWG read them alike. */
function isIPv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length > 4 || !parts.every((part) => /^(?:0|[1-9][0-9]{0,9})$/.test(part))) return false;
  const last = parts.length - 1;
  return parts.every((part, i) => Number(part) < (i < last ? 256 : 256 ** (4 - last)));
}

function isIPv6(host: string): boolean {
  const halves = host.split('::');
  if (halves.length > 2) return false;
  let groups = 0;
  for (let h = 0; h < halves.length; h += 1) {
    const half = halves[h]!;
    // Nothing before or after `::`; without one there is no empty half.
    if (half === '' && halves.length === 2) continue;
    const held = half.split(':');
    for (let g = 0; g < held.length; g += 1) {
      const group = held[g]!;
      const ends = h === halves.length - 1 && g === held.length - 1;
      if (ends && /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/.test(group) && isIPv4(group)) groups += 2;
      else if (/^[0-9a-fA-F]{1,4}$/.test(group)) groups += 1;
      else return false;
    }
  }
  return halves.length === 2 ? groups < 8 : groups === 8;
}

function isName(host: string): boolean {
  if (/[ %<>^|\\]/.test(host)) return false;
  const labels = host.split('.');
  // One dot may end a name.
  if (labels.length > 1 && labels[labels.length - 1] === '') labels.pop();
  if (labels.some((label) => label === '' || label.length > 63)) return false;
  // A last label that is a number makes the whole an IPv4 address.
  return !/^(?:[0-9]+|0[xX][0-9a-fA-F]*)$/.test(labels[labels.length - 1]!);
}

/** `url` starts with a scheme and `://`. */
export function usableAddress(url: string): boolean {
  if (url.length > MAX_URL_LENGTH || /[\x00-\x1f\x7f\uD800-\uDFFF]/u.test(url)) return false;
  const rest = url.slice(url.indexOf('://') + 3);
  const end = rest.search(/[/?#]/);
  const authority = end < 0 ? rest : rest.slice(0, end);
  const at = authority.lastIndexOf('@');
  // A `#` in a password ends the address there; a real fragment is never sent and has no use for an `@`.
  if (at < 0 && rest.includes('#') && rest.slice(rest.indexOf('#')).includes('@')) return false;
  const read = /^(\[[^\]]*\]|[^:[\]]+)(?::([0-9]*))?$/.exec(authority.slice(at + 1));
  if (read === null) return false;
  const host = read[1]!;
  const port = read[2] ?? '';
  if (port !== '' && !(Number(port) >= 1 && Number(port) <= 65535)) return false;
  return host.startsWith('[') ? isIPv6(host.slice(1, -1)) : isIPv4(host) || isName(host);
}
