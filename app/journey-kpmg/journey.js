// QuickDev Journey, KPMG edition: the same story as app/journey (a copy of its data.js), with a new look.
// A transit map of the software lifecycle: the SAP line glows, the rail snaps where there is a gap, our arch bridges
// span the gaps, and a train rides the line. No library, no server call.
// Slides: one per station (3 steps), the gap analysis (a page to read), the end. It opens on the first station
// (Requirements): there is no cover.
// Keys: right / PageDown / space = next, left / PageUp = back, Home, End, F = full screen, T = theme, S = settings.
// A clicker works. Settings (settings.js) changes the texts; content.js gives this page data.js plus those changes.
import { STATIONS, NEEDS, SOURCES, APPS, CHECKED, edited } from './content.js' // data.js, with the changes made in Settings
import { openSettings } from './settings.js'
import { BRAND } from './brand.js'

const $ = (id) => document.getElementById(id)
const svg = document.querySelector('#map svg')
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v))
const calm = matchMedia('(prefers-reduced-motion: reduce)')
const last = STATIONS.length - 1
const two = (n) => String(n).padStart(2, '0')

const STATUS = { sap: 'SAP covers it', covered: 'We close it', partial: 'Partly closed', open: 'Still open' }
const count = (s) => NEEDS.filter((n) => n.status === s).length
const gaps = NEEDS.length - count('sap')

// ---------------------------------------------------------------- brand and theme

const THEME_KEY = 'qd-journey-kpmg-theme'
// the logo of the theme (blue on light, white on dark), or the name as text when brand.js names no logo file
function logo() {
  const theme = document.documentElement.dataset.theme
  const src = BRAND.logo?.[theme] || BRAND.logo?.light || BRAND.logo?.dark
  return src ? `<img src="${esc(src)}" alt="${esc(BRAND.name)}">` : `<span class="wordmark">${esc(BRAND.name)}</span>`
}
function wordmark() {
  $('brand').innerHTML = logo()
  for (const el of document.querySelectorAll('.sign')) el.innerHTML = logo() // the last slide
}
function setTheme(theme, keep = true) {
  document.documentElement.dataset.theme = theme
  if (keep) localStorage.setItem(THEME_KEY, theme)
  const other = theme === 'dark' ? 'light' : 'dark'
  $('theme').setAttribute('aria-label', `Switch to the ${other} theme`)
  $('theme').title = `Switch to the ${other} theme (T)`
  $('theme').innerHTML = theme === 'dark'
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z"/></svg>'
  document.querySelector('meta[name="theme-color"]').content = theme === 'dark' ? '#071033' : '#ffffff'
  wordmark()
}
setTheme(localStorage.getItem(THEME_KEY) || BRAND.theme || 'light', false)
$('product').textContent = BRAND.product
const legal = () => (BRAND.legal ? `<p class="legal">${esc(BRAND.legal)}</p>` : '')

// ---------------------------------------------------------------- slides

const ICON = {
  sap: '<path d="M12 3 2 8l10 5 10-5-10-5Z"/><path d="m2 12.5 10 5 10-5"/><path d="m2 17 10 5 10-5"/>',
  gap: '<path d="M12 3.5 2.5 20h19L12 3.5Z"/><path d="M12 10v4.5M12 17.2v.1"/>',
  us: '<path d="M2 18h20"/><path d="M4 18v-3a8 8 0 0 1 16 0v3"/><path d="M8.5 18v-5.5M12 18v-6.5M15.5 18v-5.5"/>',
  done: '<path d="M20 6 9 17l-5-5"/>',
  next: '<path d="M12 5v14M5 12h14"/>',
  go: '<path d="M7 17 17 7M8 7h9v9"/>',
}
const icon = (k) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>`

// a new tab, so the presentation stays where it is
const appLink = (k, css) => `<a class="${css}" href="${esc(APPS[k][1])}" target="_blank" rel="noopener">Open ${esc(APPS[k][0])}${icon('go')}</a>`
const list = (items) => `<ul>${items.map((t, i) => `<li style="--i:${i}">${esc(t)}</li>`).join('')}</ul>`
const panel = (kind, title, items, extra = '', plain = false) => `<section class="panel ${kind} ${plain ? 'plain' : ''}">
  <h2><span class="badge">${icon(kind)}</span>${esc(title)}</h2>${list(items)}${extra}</section>`

const SLIDES = [
  ...STATIONS.map((s, i) => ({
    key: s.key, name: s.name, steps: 3, station: i,
    reveal: (j, step) => (j < i ? 2 : j === i ? step : 0),
    train: (step) => (step === 2 && i < last ? i + 0.43 : i),
    head: () => `<span class="numeral" aria-hidden="true">${two(i + 1)}</span>
      <p class="kicker">Station ${two(i + 1)} of ${two(STATIONS.length)} · ${esc(s.name)}</p><h1>${esc(s.title)}</h1>`,
    foot: () => `<div class="panels">
      ${panel('sap', 'SAP provides', s.sap)}
      ${panel('gap', s.gapTitle || 'Left to your team', s.gap, '', s.link === 'none')}
      ${panel('us', 'We add', s.us, s.app ? appLink(s.app, 'app') : '', s.link === 'loop')}</div>`,
  })),
  {
    key: 'analysis', name: 'Gap analysis', steps: 1, reading: true, overview: true, reveal: () => 2, train: () => last,
    head: () => `<p class="kicker">Gap analysis · ${NEEDS.length} needs</p>
      <h1>We close <em>${count('covered')} of ${gaps} gaps</em>, and part of ${count('partial')} more</h1>
      <p>${NEEDS.length} needs of a custom CAP app. SAP already covers ${count('sap')} of them.</p>`,
    foot: analysis,
  },
  {
    key: 'end', name: 'End', steps: 1, overview: true, reveal: () => 2, train: () => last,
    head: () => `<p class="kicker">Last stop</p><h1>Use SAP for the line, <em>and us for the gaps</em></h1>`,
    foot: () => `<div class="end">
      <section class="panel us on"><h2><span class="badge">${icon('done')}</span>Working today</h2>${bullets('covered')}</section>
      <section class="panel gap on"><h2><span class="badge">${icon('next')}</span>Next to build</h2>${bullets('open')}</section>
      <section class="panel cta on"><h2>See it on a real project</h2><p>Connect a Git repository and follow the line yourself.</p>
        ${appLink('quickdev', 'go')}<span class="sign">${logo()}</span></section></div>${legal()}`,
  },
]

function bullets(status) {
  return list(NEEDS.filter((n) => n.status === status).map((n) => n.need))
}

// the gap analysis: four figures, one bar split by result, and the table (the filters only swap its rows)
let filter = ''
function rows() {
  const name = Object.fromEntries(STATIONS.map((s) => [s.key, s.name]))
  const source = (k) => `<a href="${esc(SOURCES[k][1])}" target="_blank" rel="noopener">${esc(SOURCES[k][0])}</a>`
  return NEEDS.filter((n) => !filter || n.status === filter).map((n) => `<tr>
    <th scope="row">${esc(n.need)}<small>${esc(name[n.at])}</small></th>
    <td data-l="SAP provides">${esc(n.sap)}${n.src.length ? `<span class="src">${n.src.map(source).join('')}</span>` : ''}</td>
    <td data-l="Left to your team">${esc(n.left)}</td><td data-l="We add">${esc(n.us)}</td>
    <td data-l="Result"><span class="tag s-${n.status}">${STATUS[n.status]}</span></td></tr>`).join('')
}
function analysis() {
  const share = (s) => Math.round((count(s) / (NEEDS.length || 1)) * 100)
  return `<div class="read">
    <div class="tiles">${Object.entries(STATUS).map(([s, t]) => `<div class="tile s-${s}"><span class="label">${t}</span>
      <strong data-to="${count(s)}">${count(s)}</strong><span class="of">of ${NEEDS.length} needs</span></div>`).join('')}</div>
    <div class="tally" role="img" aria-label="${Object.entries(STATUS).map(([s, t]) => `${t}: ${count(s)} of ${NEEDS.length}`).join(', ')}">${Object.keys(STATUS)
      .filter((s) => count(s))
      .map((s) => `<div class="s-${s}" style="flex:${count(s)}" title="${STATUS[s]}: ${count(s)} of ${NEEDS.length} (${share(s)}%)">${share(s) >= 10 ? `${share(s)}%` : ''}</div>`).join('')}</div>
    <div class="filters">${[['', 'All'], ...Object.entries(STATUS)].map(([k, t]) => `<button type="button" data-filter="${k}" aria-pressed="${k === filter}">${t} (${k ? count(k) : NEEDS.length})</button>`).join('')}</div>
    <div class="sheet"><table><thead><tr><th>Need</th><th>SAP provides</th><th>Left to your team</th><th>We add</th><th>Result</th></tr></thead><tbody>${rows()}</tbody></table></div>
    <p class="note">Checked on ${CHECKED} against public SAP sources. “We found no SAP feature” means none in those sources, not proof that none exists. SAP’s roadmap can change. SAP product names are trademarks of SAP SE.${edited ? ' The content was changed in Settings in this browser.' : ''}</p>${legal()}</div>`
}

// the four figures count up when the slide opens
function countUp() {
  if (calm.matches) return
  const els = [...$('foot').querySelectorAll('[data-to]')]
  const start = performance.now()
  const tick = (t) => {
    const k = clamp((t - start) / 1100)
    const e = 1 - (1 - k) ** 3
    for (const el of els) el.textContent = Math.round(Number(el.dataset.to) * e)
    if (k < 1 && els[0]?.isConnected) requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

// ---------------------------------------------------------------- the map
// Every frame is drawn from a few numbers: spacing of the stations, camera, size, height of the line, how far the line is
// laid, the train, and how far each gap is revealed (0 whole track, 1 broken, 2 bridged). Slides only move these numbers.

const A = 0.24 // where the gap behind a station starts and ends, as a share of the spacing
const B = 0.62
const FLOW = 1600 // ms for the light in the line to travel one dash pattern; kept in step across redraws
let now = null
let goal = null
let frame = 0 // 0 = nothing is moving

function target() {
  const slide = SLIDES[at.slide]
  const W = svg.clientWidth || innerWidth
  const H = svg.clientHeight || 300
  const spacing = slide.overview ? W / (STATIONS.length + 0.4) : clamp(W * 0.62, 300, 900)
  const size = slide.overview ? (spacing < 70 ? 0.5 : 1) : spacing < 450 ? 0.75 : 1
  const drop = Math.min(52, spacing * 0.3, H * 0.2)
  const rise = Math.min(58, spacing * 0.19, H * 0.2)
  const tilt = spacing < 125
  const top = clamp(H * (tilt ? 0.3 : 0.4), rise + 40 * size, H - drop - 70)
  const stand = (86 * size) / spacing // on a wide map the train waits beside the station, not on it
  const t = slide.train ? slide.train(at.step) : 0
  return {
    spacing, size, drop, rise,
    camera: slide.overview ? spacing * 0.7 : W * 0.24 - slide.station * spacing,
    top: $('map').offsetTop + top, // measured on the page, so the line glides when a slide makes the map lower
    low: Math.min(H - 14 - top, drop + (tilt ? 112 : 92)),
    laid: last,
    train: slide.overview ? t : t === last ? t - stand : Number.isInteger(t) ? t + stand : t,
    seen: 1,
    reveal: STATIONS.map((_, i) => slide.reveal(i, at.step)),
  }
}

function draw() {
  const W = svg.clientWidth
  if (!W || !svg.clientHeight || !now) return
  const { spacing: sp, camera, size, drop, rise, low, laid, train, seen, reveal } = now
  const top = now.top - $('map').offsetTop
  const tilt = sp < 125
  const thick = 9 * size
  const X = (u) => camera + u * sp
  const level = (i) => top + (i % 2 ? drop : 0)
  const sync = `style="animation-delay:${(-(performance.now() % FLOW) / 1000).toFixed(3)}s"` // CSS animations survive the redraw
  // the height of the SAP line, and of the ride over the bridges, at u (1.5 = halfway from station 1 to 2)
  const ground = (u) => {
    const i = clamp(Math.floor(u), 0, last)
    return i === last ? level(last) : level(i) + (level(i + 1) - level(i)) * clamp((u - i - 0.72) / 0.18)
  }
  const bridged = (i) => ['bridge', 'part'].includes(STATIONS[i].link)
  const ramp = rise / sp
  const arch = (f) => rise * clamp(Math.min(f - (A - 0.04), B + 0.04 - f) / ramp)
  const ride = (u) => {
    const i = clamp(Math.floor(u), 0, last)
    return ground(u) - (bridged(i) ? arch(u - i) * clamp(reveal[i] - 1) : 0)
  }
  const pts = (list) => list.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  const line = (list, attrs) => `<polyline points="${pts(list)}" fill="none" stroke-linejoin="round" stroke-linecap="round" ${attrs}/>`
  // a line with its glow and, when it carries traffic, light that flows along it. The glows are drawn opaque in one
  // group that is faded as a whole, so where two pieces of track meet the glow does not get darker.
  let halos = ''
  const halo = (list, color, attrs = '') => {
    halos += line(list, `stroke="${color}" stroke-width="${thick * 2.8}" ${attrs}`)
  }
  const glow = (list, color, attrs = '', flow = true) => {
    halo(list, color, attrs)
    return line(list, `stroke="${color}" stroke-width="${thick}" ${attrs}`) +
      (flow ? line(list, `class="flow" ${sync} stroke-width="${Math.max(2, thick * 0.32)}"`) : '')
  }
  let out = ''

  // the open way back from Run to Requirements
  const back = clamp(reveal[last])
  if (back > 0) {
    const end = X(last + 0.42)
    out += line([[X(last), level(last)], [end, level(last)], [end, top + low], [X(-0.42), top + low], [X(-0.42), top], [X(0), top]],
      `stroke="var(--gap)" stroke-width="${thick * 0.5}" stroke-dasharray="${thick * 0.2} ${thick * 1.6}" opacity="${back * 0.9}"`)
  }
  STATIONS.forEach((s, i) => {
    if (i === last || laid <= i) return
    // a stretch of the line behind station i, only as far as it is laid
    const stretch = (us) => {
      const end = laid - i
      if (us[0] >= end) return null
      return us.filter((u) => u < end).concat(Math.min(end, us.at(-1))).map((u) => [X(i + u), ground(i + u)])
    }
    const blue = (us, attrs, flow) => {
      const p = stretch(us)
      return p ? glow(p, 'var(--sap)', attrs, flow) : ''
    }
    if (!bridged(i)) {
      out += blue([0, 0.72, 0.9, 1])
      return
    }
    const broken = clamp(reveal[i])
    const built = clamp(reveal[i] - 1)
    out += blue([0, A]) + blue([B, 0.72, 0.9, 1])
    if (broken < 1) out += blue([A - 0.005, B + 0.005], `opacity="${1 - broken}"`, broken === 0)
    const g = level(i) // the ground is level between A and B
    const xa = X(i + A)
    const xb = X(i + B)
    if (broken > 0 && laid - i > B) {
      // the rail has snapped: both ends bend down, a stop block on each, and only the outline of the missing track
      const bend = Math.min(thick * 2.2, (xb - xa) * 0.07) // smaller on the overview, where the gaps are short
      const post = Math.min(thick * 1.3, (xb - xa) * 0.06)
      const snap = `stroke="var(--sap)" stroke-width="${thick}" stroke-linecap="butt" opacity="${broken}"`
      out += line([[xa - 1, g], [xa + bend, g + bend * 0.55]], snap) + line([[xb + 1, g], [xb - bend, g + bend * 0.55]], snap)
      if (xb - xa > 150) out += line([[xa + bend * 1.6, g], [xb - bend * 1.6, g]],
        `stroke="var(--gap)" stroke-width="${Math.max(1.5, thick * 0.28)}" stroke-linecap="butt" stroke-dasharray="${thick * 0.9} ${thick * 0.7}" opacity="${broken * 0.9}"`)
      for (const x of [xa - thick * 0.2, xb + thick * 0.2]) {
        halo([[x, g - post], [x, g + post]], 'var(--gap)', `opacity="${broken}"`)
        out += line([[x, g - post], [x, g + post]], `stroke="var(--gap)" stroke-width="${thick * 0.7}" opacity="${broken}"`)
      }
    }
    if (built > 0) {
      const from = A - 0.04
      const to = B + 0.04
      const cut = from + (to - from) * built
      const part = s.link === 'part'
      const fade = `opacity="${(part ? 0.55 : 0.85) * built}"`
      // under the deck: an arch from one broken end to the other, with hangers, drawn as far as the deck is built
      const h = rise * 0.72
      const archAt = (t) => [xa + (xb - xa) * t, g - 4 * h * t * (1 - t)]
      const xCut = X(i + cut)
      const curve = []
      for (let k = 0; k <= 20; k++) if (archAt(k / 20)[0] <= xCut) curve.push(archAt(k / 20))
      if (curve.length > 1) out += line(curve, `stroke="var(--us)" stroke-width="${Math.max(2, thick * 0.5)}" ${fade}`)
      for (let k = 1; k < 8; k++) {
        const [x, y] = archAt(k / 8)
        const deck = g - arch((x - camera) / sp - i)
        if (x <= xCut && y - deck > thick) out += line([[x, deck + thick / 2], [x, y]], `stroke="var(--us)" stroke-width="${Math.max(1.5, thick * 0.26)}" ${fade}`)
      }
      const us = [from, from + ramp, to - ramp, to].filter((u) => u < cut).concat(cut)
      const dash = part ? `stroke-dasharray="${thick * (sp < 250 ? 1.2 : 2.4)} ${thick * (sp < 250 ? 0.8 : 1.1)}" stroke-linecap="butt"` : ''
      out += glow(us.map((u) => [X(i + u), level(i) - arch(u)]), 'var(--us)', dash, !part)
    }
    // on the station's own slide the gap and the bridge are named, under the track
    if (i === SLIDES[at.slide].station && sp > 250 && broken > 0) {
      const tag = (text, color, ink, opacity) => {
        const fs = 14 * Math.min(size, 1.2)
        const w = text.length * fs * 0.62 + 30
        const x = (xa + xb) / 2
        const y = g + 26 * size + thick
        return `<g class="tagline" opacity="${opacity.toFixed(2)}"><rect x="${x - w / 2}" y="${y - fs}" width="${w}" height="${fs * 2}" rx="${fs}" fill="${color}"/>
          <text x="${x}" y="${y}" font-size="${fs}" text-anchor="middle" dominant-baseline="central" fill="${ink}">${text}</text></g>`
      }
      out += tag('Gap: done by hand', 'var(--gap)', 'var(--on-gap)', broken * (1 - built))
      if (built > 0) out += tag(s.link === 'part' ? 'Our bridge, partly built' : 'Our bridge', 'var(--us)', '#fff', built)
    }
  })
  const r = 13 * size
  const here = SLIDES[at.slide].station
  STATIONS.forEach((s, i) => {
    const x = X(i)
    const y = level(i)
    const there = i ? clamp((laid - i) * 5 + 1) : 1 // a station appears when the line reaches it
    if (x < -200 || x > W + 200 || !there) return
    const label = tilt
      ? `<text class="name" x="${x}" y="${y + r + 16}" font-size="13" transform="rotate(42 ${x} ${y + r + 16})">${s.name}</text>`
      : `<text class="name" x="${x}" y="${y + r + 28 * Math.min(size, 1.3)}" font-size="${sp > 250 ? 19 : 14}" text-anchor="middle">${s.name}</text>`
    const num = r >= 10 ? `<text class="num" x="${x}" y="${y}" font-size="${(r * 0.78).toFixed(1)}" text-anchor="middle" dominant-baseline="central">${two(i + 1)}</text>` : ''
    out += `<g class="stop ${i === here ? 'here' : ''}" data-stop="${s.key}" opacity="${there}">
      ${i === here ? `<circle class="ring" ${sync} cx="${x}" cy="${y}" r="${r}"/>` : ''}
      <circle cx="${x}" cy="${y}" r="${r + 12}" fill="transparent"/>
      <circle class="dot" cx="${x}" cy="${y}" r="${r}" stroke-width="${Math.max(2, r * 0.22)}"/>${num}${label}</g>`
  })
  // the train: two cars that follow the track, over the bridges too, with a headlight in front
  const big = sp > 250 ? 1.3 : 1 // next to a station the train is the main actor
  const gap = (44 * size * big) / sp
  const park = sp < 250 ? clamp((train - last) * 10 + 1) : 0 // at the last station both cars stand level
  const car = (u, front) => {
    const v = clamp(u, 0, last)
    const y = ride(v) + (level(last) - ride(v)) * park
    const turn = ((Math.atan2(ride(v + 0.01) - ride(v - 0.01), 0.02 * sp) * 180) / Math.PI) * (1 - park)
    const body = front
      ? '<path class="body" d="M-17 -10H6C15 -10 21 -3 21 6V10H-20V-7Q-20 -10 -17 -10Z"/><path class="glass" d="M7 -6H10Q15 -6 17 0H7Z"/><rect class="glass" x="-15" y="-6" width="7" height="6" rx="1.5"/><rect class="glass" x="-5" y="-6" width="7" height="6" rx="1.5"/><circle class="lamp" cx="19" cy="4" r="1.8"/>'
      : '<rect class="body" x="-20" y="-10" width="40" height="20" rx="4"/><rect class="glass" x="-16" y="-6" width="7" height="6" rx="1.5"/><rect class="glass" x="-6" y="-6" width="7" height="6" rx="1.5"/><rect class="glass" x="4" y="-6" width="7" height="6" rx="1.5"/>'
    const beam = front ? '<path d="M20 2L70 -8V18Z" fill="url(#beam)"/>' : ''
    return `<g transform="translate(${X(u).toFixed(1)} ${y.toFixed(1)}) rotate(${turn.toFixed(1)}) translate(0 ${-(thick / 2 + 11 * size * big)}) scale(${size * big})">${beam}${body}<rect class="stripe" x="-20" y="5" width="40" height="2.2"/><circle class="wheel" cx="-12" cy="10" r="3"/><circle class="wheel" cx="12" cy="10" r="3"/></g>`
  }
  out += `<defs><linearGradient id="carbody" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1e49e2"/><stop offset="1" stop-color="#7213ea"/></linearGradient>
      <linearGradient id="beam" gradientUnits="userSpaceOnUse" x1="20" y1="0" x2="70" y2="0"><stop offset="0" style="stop-color:var(--lamp);stop-opacity:.55"/><stop offset="1" style="stop-color:var(--lamp);stop-opacity:0"/></linearGradient></defs>
    <g class="train" data-at="${train.toFixed(2)}" opacity="${seen}">${car(train - gap / 2, false)}${car(train + gap / 2, true)}</g>`
  svg.innerHTML = `<g class="halos">${halos}</g>${out}`
}

const RIDE = 3800
function move({ jump, back } = {}) {
  goal = target()
  cancelAnimationFrame(frame)
  frame = 0
  if (!now || jump || calm.matches) {
    now = goal
    draw()
    return
  }
  const from = now
  const wide = SLIDES[at.slide].overview
  const way = goal.train - from.train
  const hop = way < -0.9 || (back && way > 0.9) // never drive the whole line backwards: the train fades out and is there
  const ride = !hop && way > 2
  const ms = ride ? RIDE : wide ? 1700 : 1100
  const start = performance.now()
  const ease = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2)
  const mix = (a, b, k) => a + (b - a) * k
  const tick = (t) => {
    const ago = Math.max(0, t - start)
    if (ago >= ms) {
      frame = 0
      now = goal
      draw()
      return
    }
    const e = ease(ago / ms)
    const quick = ease(clamp(ago / 900))
    const view = wide ? ease(clamp(ago / 1400)) : e // next to a station the camera stays with the train
    const train = hop ? (ago < ms / 2 ? from.train : goal.train) : mix(from.train, goal.train, e)
    now = { train, seen: hop ? Math.abs(1 - (2 * ago) / ms) : 1 }
    for (const k of ['spacing', 'camera', 'size', 'drop', 'rise', 'top', 'low']) now[k] = mix(from[k], goal[k], view)
    // the line is laid ahead of the train (when the page opens)
    now.laid = goal.laid < from.laid ? from.laid : Math.min(goal.laid, Math.max(mix(from.laid, goal.laid, e), ride ? train + 0.4 : 0))
    now.reveal = goal.reveal.map((v, i) => {
      let k = quick
      if (v > from.reveal[i] && ride) k = Math.min(quick, clamp((train - i + 0.6) / 0.6)) // each bridge is built as the train comes
      else if (v > from.reveal[i] && wide) k = ease(clamp((ago - i * 160) / 500)) // the gaps open one after the other
      return mix(from.reveal[i], v, k)
    })
    draw()
    frame = requestAnimationFrame(tick)
  }
  frame = requestAnimationFrame(tick)
}

// ---------------------------------------------------------------- moving through the slides

const at = { slide: 0, step: 0 }
const total = SLIDES.reduce((n, s) => n + s.steps, 0)
const named = SLIDES
let shown = -1
let shownHead = ''

function show(how) {
  const slide = SLIDES[at.slide]
  const fresh = shown !== at.slide
  shown = at.slide
  document.body.classList.toggle('reading', !!slide.reading)
  document.body.dataset.kind = slide.station !== undefined ? 'station' : slide.key
  const head = slide.head(at.step)
  if (head !== shownHead) $('head').innerHTML = shownHead = head // a new step of a station keeps its title still
  if (fresh) {
    $('foot').innerHTML = slide.foot(slide.station === undefined ? at.step : -1)
    $('foot').offsetHeight // the first panel rises from its hidden state
    $('stage').scrollTop = 0
    if (slide.reading) countUp()
  }
  // only switch what the step changes, so a panel that is already there stays still
  const on = [...$('foot').querySelectorAll('.panels .panel')]
  on.forEach((p, i) => p.classList.toggle('on', i <= at.step))
  if (on.length && at.step > 0) on[at.step].scrollIntoView({ block: 'nearest', behavior: calm.matches ? 'auto' : 'smooth' })
  const stop = slide.key
  for (const b of $('stops').children) {
    if (b.dataset.stop === stop) {
      b.setAttribute('aria-current', 'step')
      $('stops').scrollLeft = b.offsetLeft - ($('stops').clientWidth - b.offsetWidth) / 2 // small screens: the row scrolls
    } else b.removeAttribute('aria-current')
  }
  $('count').innerHTML = `<b>${two(named.findIndex((s) => s.key === stop) + 1)}</b> / ${two(named.length)}`
  const done = SLIDES.slice(0, at.slide).reduce((n, s) => n + s.steps, at.step)
  document.body.style.setProperty('--done', done / (total - 1)) // the bar fills, and the aurora drifts with the story
  $('prev').disabled = done === 0
  $('next').disabled = done === total - 1
  history.replaceState(null, '', `#${slide.key}${at.step ? `.${at.step + 1}` : ''}`)
  move(how)
  label()
}

function next() {
  if (at.step < SLIDES[at.slide].steps - 1) at.step++
  else if (at.slide < SLIDES.length - 1) Object.assign(at, { slide: at.slide + 1, step: 0 })
  else return
  show()
}

function prev() {
  if (at.step > 0) at.step--
  else if (at.slide > 0) Object.assign(at, { slide: at.slide - 1, step: SLIDES[at.slide - 1].steps - 1 })
  else return
  show({ back: true })
}

function open(name, how) {
  const [k, step] = String(name).split('.')
  const i = SLIDES.findIndex((s) => s.key === k)
  if (i < 0) return false
  Object.assign(at, { slide: i, step: clamp((parseInt(step, 10) || 1) - 1, 0, SLIDES[i].steps - 1) })
  show(how)
  return true
}

// Play goes through every slide up to the end. How long it waits depends on how much there is to read.
const ended = () => at.slide === SLIDES.length - 1
function wait() {
  const slide = SLIDES[at.slide]
  if (slide.reading) return 15000
  const text = slide.station === undefined ? $('head') : $('foot').querySelectorAll('.panel')[at.step]
  return clamp(2500 + text.textContent.length * 45, 4500, 10000)
}

let timer = 0
function play(on) {
  clearTimeout(timer)
  timer = 0
  if (on) {
    if (ended()) open(SLIDES[0].key)
    else next()
    queue()
  }
  label()
}
function queue() {
  timer = ended() ? 0 : setTimeout(() => {
    next()
    queue()
    label()
  }, wait())
}
function label() {
  const text = timer ? 'Pause' : ended() ? 'Play again' : 'Play'
  const shape = timer ? '<path d="M8 5v14M16 5v14"/>' : ended() ? '<path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4.5h4.5"/>' : '<path d="M7 4.5v15l12-7.5-12-7.5Z"/>'
  if ($('play').textContent !== text) $('play').innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${shape}</svg><span>${text}</span>`
  $('play').classList.toggle('playing', !!timer)
}

const manual = (fn) => () => {
  play(false)
  fn()
}
const fullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.())
const toggleTheme = () => {
  setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark')
  draw()
}

$('stops').innerHTML = named.map((s) => `<button type="button" data-stop="${s.key}">${s.name}</button>`).join('')
$('next').onclick = manual(next)
$('prev').onclick = manual(prev)
$('play').onclick = () => play(!timer)
$('full').onclick = fullscreen
$('theme').onclick = toggleTheme
$('settings').onclick = manual(openSettings)
$('settings').classList.toggle('active', !!edited)
$('brand').onclick = (e) => {
  e.preventDefault()
  manual(() => open(SLIDES[0].key))()
}
if (!document.fullscreenEnabled) $('full').style.display = 'none'
document.addEventListener('fullscreenchange', () => $('full').classList.toggle('active', !!document.fullscreenElement))

document.addEventListener('click', (e) => {
  if (e.target.closest('#foot a')) play(false) // somebody looks at an app
  const stop = e.target.closest('[data-stop]')
  if (stop) {
    play(false)
    open(stop.dataset.stop)
  }
  const f = e.target.closest('[data-filter]')
  if (f) {
    play(false)
    filter = f.dataset.filter
    $('foot').querySelector('tbody').innerHTML = rows()
    for (const b of $('foot').querySelectorAll('[data-filter]')) b.setAttribute('aria-pressed', b === f)
  }
})

document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return
  if (document.querySelector('dialog[open]')) return // Settings is open: keys are for typing
  const control = e.target.closest?.('button, a')
  const reading = SLIDES[at.slide].reading
  const scroll = reading && { ArrowDown: 80, ArrowUp: -80, ' ': control ? 0 : $('stage').clientHeight * (e.shiftKey ? -0.85 : 0.85) }[e.key]
  if (scroll) {
    play(false)
    $('stage').scrollBy({ top: scroll })
  } else if (e.key === 'ArrowRight' || e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey && !control && !reading)) manual(next)()
  else if (e.key === 'ArrowLeft' || e.key === 'PageUp') manual(prev)()
  else if (e.key === 'Home') manual(() => open(SLIDES[0].key))()
  else if (e.key === 'End') manual(() => open('end'))()
  else if (e.key === 'f' || e.key === 'F') fullscreen()
  else if (e.key === 't' || e.key === 'T') toggleTheme()
  else if (e.key === 's' || e.key === 'S') manual(openSettings)()
  else return
  e.preventDefault()
})

let touch = null
$('stage').addEventListener('touchstart', (e) => (touch = e.touches.length === 1 ? e.touches[0] : null), { passive: true })
$('stage').addEventListener('touchend', (e) => {
  if (!touch) return
  const dx = e.changedTouches[0].clientX - touch.clientX
  const dy = e.changedTouches[0].clientY - touch.clientY
  if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy)) manual(dx < 0 ? next : prev)()
})

// somebody reads the gap analysis: do not play on
for (const e of ['wheel', 'pointerdown']) $('stage').addEventListener(e, () => SLIDES[at.slide].reading && timer && play(false), { passive: true })

addEventListener('hashchange', manual(() => open(location.hash.slice(1), { jump: true })))
new ResizeObserver(() => {
  goal = target()
  if (!frame) now = goal // while something moves, it simply moves to the new place
  draw()
}).observe($('map'))

// with no slide in the address (or an old #start / #route), the page opens on Requirements and lays the line
if (!open(location.hash.slice(1), { jump: true })) {
  show({ jump: true })
  now = { ...now, laid: 0 }
  move()
}
