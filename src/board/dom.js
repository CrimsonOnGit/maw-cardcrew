// Making elements, and bringing what is on the page up to date without touching what has stayed the same. All text goes in as text.

const DRAWN = new Set(['svg', 'g', 'path', 'circle', 'rect', 'use']);
const HANDLERS = /** @type {const} */ (['onclick', 'onsubmit', 'onkeydown', 'onchange', 'oninput', 'onpaste']);

/**
 * @typedef {Node | string | number | false | null | undefined} Part
 * @typedef {Record<string, unknown> & { vars?: Record<string, string | number> }} Attributes vars: variables of the style.
 */

/**
 * @param {string} tag
 * @param {Attributes | null} [attributes]
 * @param {(Part | Part[])[]} parts
 */
export function h(tag, attributes, ...parts) {
  const element = /** @type {HTMLElement} */ (DRAWN.has(tag) ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag));
  for (const [name, value] of Object.entries(attributes ?? {})) {
    if (name === 'vars') for (const [key, one] of Object.entries(/** @type {object} */ (value))) element.style.setProperty(key, String(one));
    else if (typeof value === 'function') Object.assign(element, { [name]: value });
    else if (value !== false && value !== null && value !== undefined) element.setAttribute(name, value === true ? '' : String(value));
  }
  for (const part of parts.flat()) if (part !== false && part !== null && part !== undefined) element.append(part instanceof Node ? part : String(part));
  return element;
}

/** A sign from the list in the page. @param {string} name */
export const sign = (name) => h('svg', { class: name === 'loading' ? 'i turn' : 'i', 'aria-hidden': 'true' }, h('use', { href: `#${name}` }));

/** @param {Node} node */
const keyOf = (node) => (node instanceof Element ? node.getAttribute('data-key') : null);

/** Gives an element these parts. What was there and is still wanted stays, with its place in the page, its focus and what was typed into it. @param {Element} place @param {Part[]} parts */
export function show(place, ...parts) {
  const wanted = document.createDocumentFragment();
  for (const part of parts) if (part !== false && part !== null && part !== undefined) wanted.append(part instanceof Node ? part : String(part));
  const { activeElement } = document,
    focused = activeElement && place.contains(activeElement) ? keyOf(activeElement) : null;
  children(place, wanted);
  // A card that has gone to another column is a new element there.
  if (focused && !place.contains(document.activeElement))
    /** @type {HTMLElement | null} */ (place.querySelector(`[data-key="${CSS.escape(focused)}"]`))?.focus({ preventScroll: true });
}

/** @param {Node} place @param {Node} wanted */
function children(place, wanted) {
  const known = new Map();
  for (const node of place.childNodes) if (keyOf(node)) known.set(keyOf(node), node);
  let at = place.firstChild;
  for (const want of [...wanted.childNodes]) {
    const key = keyOf(want),
      have = key ? known.get(key) : at && !keyOf(at) ? at : null;
    if (!have || have.nodeName !== want.nodeName) {
      place.insertBefore(want, at);
      continue;
    }
    if (have === at) at = have.nextSibling;
    else place.insertBefore(have, at);
    same(have, want);
  }
  while (at) {
    const next = at.nextSibling;
    place.removeChild(at);
    at = next;
  }
}

/** @param {Node} have @param {Node} want */
function same(have, want) {
  if (!(have instanceof Element) || !(want instanceof Element)) {
    if (have.nodeValue !== want.nodeValue) have.nodeValue = want.nodeValue;
    return;
  }
  // What somebody has unfolded stays so.
  for (const { name } of [...have.attributes])
    if (name !== 'style' && !(name === 'open' && have.nodeName === 'DETAILS') && !want.hasAttribute(name)) have.removeAttribute(name);
  for (const { name, value } of want.attributes) if (name !== 'style' && have.getAttribute(name) !== value) have.setAttribute(name, value);
  const [old, now] = /** @type {HTMLElement[]} */ ([have, want]);
  if (old.style.cssText !== now.style.cssText) old.style.cssText = now.style.cssText;
  for (const name of HANDLERS) if (old[name] || now[name]) Object.assign(old, { [name]: now[name] });
  if (have.nodeName !== 'TEXTAREA') children(have, want);
}
