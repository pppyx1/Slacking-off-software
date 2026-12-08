// Returns the end (or start when reading backwards) of the text that fits.
export function fitText(
  text: string,
  offset: number,
  direction: 1 | -1,
  fits: (value: string) => boolean,
) {
  const remaining = direction === 1 ? text.length - offset : offset
  if (remaining === 0) return offset

  const endAt = (length: number) => offset + direction * length
  const fitsLength = (length: number) => {
    const end = endAt(length)
    return fits(text.slice(Math.min(offset, end), Math.max(offset, end)))
  }

  let low = 0
  let high = Math.min(256, remaining)
  while (fitsLength(high)) {
    if (high === remaining) return endAt(high)
    low = high
    high = Math.min(2 * high, remaining)
  }
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2)
    if (fitsLength(middle)) low = middle
    else high = middle
  }

  let end = endAt(low || 1)
  // Keep UTF-16 surrogate pairs together. Always advance, even in a tiny window.
  const code = text.charCodeAt(end)
  if (code >= 0xdc00 && code <= 0xdfff) {
    end += Math.abs(end - offset) > 1 ? -direction : direction
  }
  return end
}
