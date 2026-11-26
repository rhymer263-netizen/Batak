// Küçük DOM yardımcıları: öğe oluşturma, modal, bildirim, panoya kopyalama

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/**
 * h('div.cls#id', {attrs, on: {click}}, ...children)
 * Metinler her zaman textContent ile eklenir (XSS'e karşı güvenli).
 */
export function h(tag, props, ...children) {
  if (props == null || typeof props !== 'object' || props instanceof Node || Array.isArray(props)) {
    children.unshift(props);
    props = {};
  }
  const m = tag.match(/^([a-z0-9]+)?((?:[.#][\w-]+)*)$/i);
  const el = document.createElement((m && m[1]) || 'div');
  if (m && m[2]) {
    for (const part of m[2].match(/[.#][\w-]+/g) || []) {
      if (part[0] === '.') el.classList.add(part.slice(1));
      else el.id = part.slice(1);
    }
  }
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
    else if (k === 'class') el.className += ' ' + v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else if (c instanceof Node) el.append(c);
    else el.append(document.createTextNode(String(c)));
  }
}

// ------------------------------------------------------------ modal

let current = null;

export function openModal({ id = 'modal', title, body, actions = [], wide = false, dismissible = true, onClose } = {}) {
  closeModal();
  const root = $('#modal-root');
  const close = () => closeModal(id);
  const head = h(
    'div.modal-head',
    h('h2', title || ''),
    dismissible ? h('button.icon-btn', { type: 'button', 'aria-label': 'Kapat', on: { click: close } }, '✕') : null
  );
  const acts = actions.length
    ? h(
        'div.modal-actions',
        actions.map((a) =>
          h(
            `button.btn${a.cls ? '.' + a.cls.split(' ').join('.') : ''}`,
            {
              type: 'button',
              disabled: !!a.disabled,
              id: a.id || null,
              on: {
                click: (e) => {
                  const r = a.onClick ? a.onClick(e) : undefined;
                  if (r !== false && a.close !== false) close();
                },
              },
            },
            a.label
          )
        )
      )
    : null;
  const modal = h(`div.modal${wide ? '.wide' : ''}`, { role: 'dialog', 'aria-modal': 'true' }, head, h('div.modal-body', body), acts);
  const backdrop = h('div.modal-backdrop', modal);
  if (dismissible) {
    backdrop.addEventListener('mousedown', (e) => {
      if (e.target === backdrop) close();
    });
  }
  root.append(backdrop);
  current = { id, el: backdrop, onClose, dismissible };
  const focus = modal.querySelector('input, select');
  if (focus) setTimeout(() => focus.focus(), 30);
  return { close, el: modal };
}

export function closeModal(id) {
  if (!current) return;
  if (id && current.id !== id) return;
  const c = current;
  current = null;
  c.el.remove();
  if (c.onClose) c.onClose();
}

export function modalOpen(id) {
  return !!current && (!id || current.id === id);
}

export function modalDismissible() {
  return !!current && current.dismissible;
}

// ------------------------------------------------------------ bildirim

export function toast(text, kind = '', ms = 2600) {
  const root = $('#toasts');
  const el = h(`div.toast${kind ? '.' + kind : ''}`, text);
  root.append(el);
  while (root.children.length > 3) root.firstChild.remove();
  setTimeout(() => {
    el.style.transition = 'opacity .3s';
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 320);
  }, ms);
}

// ------------------------------------------------------------ pano

export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* aşağıdaki yönteme düş */
  }
  // HTTP (güvenli olmayan) bağlantılarda yedek yöntem
  const ta = h('textarea', { style: { position: 'fixed', left: '-9999px', top: '0' } });
  ta.value = text;
  document.body.append(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

/** Türkçe ilgi eki: Ahmet'in, Ayşe'nin, Oğuz'un ... */
export function genitive(name) {
  const lower = name.toLocaleLowerCase('tr');
  const vowels = 'aeıioöuü';
  const last = [...lower].reverse().find((ch) => vowels.includes(ch));
  if (!last) return `${name} -`;
  const map = { a: 'ın', ı: 'ın', e: 'in', i: 'in', o: 'un', u: 'un', ö: 'ün', ü: 'ün' };
  const endsVowel = vowels.includes(lower[lower.length - 1]);
  return `${name}'${endsVowel ? 'n' : ''}${map[last]}`;
}

export function initials(name) {
  const parts = String(name || '?').trim().split(/\s+/);
  const a = parts[0] ? [...parts[0]][0] : '?';
  const b = parts[1] ? [...parts[1]][0] : '';
  return (a + b).toLocaleUpperCase('tr');
}
