import { APPS, appFor, cleanUrl, readLinks } from './apps.js';

const $ = (id) => document.getElementById(id);
const KEY = 'launcher:links';

/* ---------- Apps ---------- */

$('tiles').innerHTML = APPS.map((a) => `
  <a class="tile" href="#/${a.id}" style="background:${a.bg};color:${a.ink}">
    <span class="words"><strong>${a.name}</strong><span>${a.about}</span></span>
    <span class="art"><img src="${a.path}icons/icon.svg" alt=""></span>
  </a>`).join('');
$('rail-apps').innerHTML = APPS.map((a) => `
  <a href="#/${a.id}" data-app="${a.id}" title="${a.name}"><img src="${a.path}icons/icon.svg" alt=""><span>${a.short}</span></a>`).join('');

// Each app runs in its own frame, which stays loaded so switching back is instant.
const frames = new Map();
let current = null;

/**
 * An app in a frame can't tell that you've switched to another one: the browser only
 * reports the whole tab being hidden. Several apps rely on that report to lock themselves
 * and save, so give them the same signal here.
 */
function wire(f) {
  const { contentDocument: doc, contentWindow: win } = f.el;
  if (!doc || !win) return;
  const seen = () => (f.active ? document.visibilityState : 'hidden');
  Object.defineProperty(doc, 'visibilityState', { configurable: true, get: seen });
  Object.defineProperty(doc, 'hidden', { configurable: true, get: () => seen() === 'hidden' });
  // An app you've already left must not hear the tab itself come and go: that would restart its lock timer.
  win.addEventListener('visibilitychange', (e) => { if (e.isTrusted && !f.active) e.stopImmediatePropagation(); }, true);
  if (!f.active) tell(f);
}
function tell(f) {
  const { contentDocument: doc, contentWindow: win } = f.el;
  if (doc && win) doc.dispatchEvent(new win.Event('visibilitychange', { bubbles: true }));
}
function setActive(f, on) {
  if (f.active === on) return;
  f.active = on;
  tell(f); // before it is shown, so a locked app never flashes its contents
  f.el.classList.toggle('on', on);
}

function openFrame(app) {
  const el = document.createElement('iframe');
  el.title = app.name;
  el.src = app.path;
  el.className = 'on';
  const f = { el, active: true };
  el.addEventListener('load', () => wire(f)); // also after the app reloads itself to update
  frames.set(app.id, f);
  $('stage').append(el);
  return f;
}

function route() {
  const app = appFor(location.hash);
  if (current && current !== app) setActive(frames.get(current.id), false);
  current = app;
  $('home').hidden = !!app;
  $('stage').hidden = !app;
  document.title = app ? app.name : 'My Apps';
  for (const a of document.querySelectorAll('.rail a[data-app]')) {
    if (a.dataset.app === (app?.id ?? '')) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  $('own-tab').hidden = !app;
  if (!app) return;
  $('own-tab').href = app.path;
  const f = frames.get(app.id) || openFrame(app);
  setActive(f, true);
  f.el.focus();
}
addEventListener('hashchange', route);
route();

/* ---------- Your links (kept in this browser only) ---------- */

let links = readLinks(localStorage.getItem(KEY));
let editing = -1;

function drawLinks() {
  $('links').replaceChildren(...links.map((l, i) => {
    const li = document.createElement('li');
    const a = Object.assign(document.createElement('a'), { href: l.url, target: '_blank', rel: 'noopener noreferrer' });
    const name = Object.assign(document.createElement('strong'), { textContent: l.name });
    const host = Object.assign(document.createElement('span'), { textContent: new URL(l.url).hostname });
    a.append(name, host);
    const edit = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Edit' });
    edit.setAttribute('aria-label', `Edit ${l.name}`);
    edit.addEventListener('click', () => openForm(i));
    li.append(a, edit);
    return li;
  }));
  $('no-links').hidden = links.length > 0;
}
function save(next) {
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch {
    $('link-error').textContent = 'This browser wouldn’t save it. Check that site storage is allowed.';
    return;
  }
  links = next;
  drawLinks();
  $('link-dialog').close();
}
function openForm(i) {
  editing = i;
  $('link-title').textContent = i < 0 ? 'Add a link' : 'Edit link';
  $('link-name').value = links[i]?.name ?? '';
  $('link-url').value = links[i]?.url ?? '';
  $('link-error').textContent = '';
  $('link-remove').hidden = i < 0;
  $('link-dialog').showModal();
}
$('add-link').addEventListener('click', () => openForm(-1));
$('link-cancel').addEventListener('click', () => $('link-dialog').close());
$('link-remove').addEventListener('click', () => save(links.filter((_, i) => i !== editing)));
$('link-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = $('link-name').value.trim();
  const url = cleanUrl($('link-url').value);
  if (!name || !url) {
    $('link-error').textContent = name ? 'That doesn’t look like a web address.' : 'Give it a name.';
    $(name ? 'link-url' : 'link-name').focus();
    return;
  }
  save(editing < 0 ? [...links, { name, url }] : links.map((l, i) => (i === editing ? { name, url } : l)));
});
// Another tab changed them.
addEventListener('storage', (e) => {
  if (e.key !== KEY) return;
  if ($('link-dialog').open) $('link-dialog').close();
  links = readLinks(e.newValue);
  drawLinks();
});
drawLinks();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
