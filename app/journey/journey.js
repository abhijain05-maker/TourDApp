// QuickDev Journey: a presentation of the software lifecycle as a railway map. No library, no server call.
// Slides: cover (only the first stretch of track), the whole route (3 steps: the line, the gaps, the bridges), one slide per station (3 steps), the gap analysis (a page to read), the end.
// Keys: right / PageDown / space = next, left / PageUp = back, Home, End, F = full screen. A presenter's clicker works.
import { STATIONS, NEEDS, SOURCES, APPS, CHECKED } from './data.js'

const $ = (id) => document.getElementById(id)
const svg = document.querySelector('#map svg')
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v))
const calm = matchMedia('(prefers-reduced-motion: reduce)')
const last = STATIONS.length - 1

const STATUS = { sap: 'SAP covers it', covered: 'We close it', partial: 'Partly closed', open: 'Still open' }
const count = (s) => NEEDS.filter((n) => n.status === s).length
const gaps = NEEDS.length - count('sap')

// ---------------------------------------------------------------- slides

const key = (step) => `<div class="key">
  <span style="--c:var(--sap)">SAP’s line</span>
  <span class="later ${step >= 1 ? 'on' : ''}" style="--c:var(--gap)">Gap: your team does it by hand</span>
  <span class="later ${step >= 2 ? 'on' : ''}" style="--c:var(--us)">Our bridge</span></div>`

// a new tab, so the presentation stays where it is
const appLink = (k, css) => `<a class="${css}" href="${esc(APPS[k][1])}" target="_blank" rel="noopener">Open ${esc(APPS[k][0])}</a>`
const list = (items) => `<ul>${items.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`

const SLIDES = [
  {
    key: 'start', name: 'Start', steps: 1, cover: true, overview: true, reveal: () => 0,
    head: () => `<h1>SAP lays the track. We bridge the gaps.</h1>
      <p>How SAP and QuickDev together take a custom CAP app on SAP BTP from requirements to production.</p>
      <div class="begin"><button type="button" class="go" data-begin>Start the journey</button><span>It plays by itself. Use Pause or Next to take over.</span></div>`,
    foot: () => '',
  },
  {
    key: 'route', under: 'start', steps: 3, // no name in the menu: it belongs to Start
    overview: true, reveal: (i, step) => step, train: (step) => (step === 1 ? 0 : last),
    head: (step) => [
      `<h1>SAP’s line reaches every stage</h1><p>Cloud ALM, SAP Build, Joule, CI/CD and WalkMe cover the lifecycle from end to end.</p>`,
      `<h1>For a custom app, the track has gaps</h1><p>SAP’s tools serve every customer. Your guidelines, your screens and your landscape are left to the team.</p>`,
      `<h1>We bridge the gaps, next to SAP</h1><p>We replace nothing SAP does well. A dashed bridge is only partly built, and the way back from Run is still open.</p>`,
    ][step],
    foot: (step) => key(step),
  },
  ...STATIONS.map((s, i) => ({
    key: s.key, name: s.name, steps: 3, station: i,
    reveal: (j, step) => (j < i ? 2 : j === i ? step : 0),
    train: (step) => (step === 2 && i < last ? i + 0.43 : i),
    head: () => `<h1>${esc(s.title)}</h1>`,
    foot: () => `<div class="panels">
      <section class="panel sap"><h2>SAP provides</h2>${list(s.sap)}</section>
      <section class="panel gap ${s.link === 'none' ? 'plain' : ''}"><h2>${esc(s.gapTitle || 'Left to your team')}</h2>${list(s.gap)}</section>
      <section class="panel us ${s.link === 'loop' ? 'plain' : ''}"><h2>We add</h2>${list(s.us)}${s.app ? appLink(s.app, 'app') : ''}</section></div>`,
  })),
  {
    key: 'analysis', name: 'Gap analysis', steps: 1, reading: true, overview: true, reveal: () => 2, train: () => last,
    head: () => `<h1>We close ${count('covered')} of ${gaps} gaps, and part of ${count('partial')} more</h1>
      <p>${NEEDS.length} needs of a custom CAP app. SAP already covers ${count('sap')} of them.</p>`,
    foot: analysis,
  },
  {
    key: 'end', name: 'End', steps: 1, overview: true, reveal: () => 2, train: () => last,
    head: () => `<h1>Use SAP for the line, and us for the gaps</h1>`,
    foot: () => `<div class="end">
      <section><h2>Working today</h2>${bullets('covered')}</section>
      <section><h2>Next to build</h2>${bullets('open')}</section>
      <section><h2>See it on a real project</h2><p>Connect a Git repository and follow the line yourself.</p>
        ${appLink('quickdev', 'go')}</section></div>`,
  },
]

function bullets(status) {
  return `<ul>${NEEDS.filter((n) => n.status === status).map((n) => `<li>${esc(n.need)}</li>`).join('')}</ul>`
}

let filter = ''
function analysis() {
  const name = Object.fromEntries(STATIONS.map((s) => [s.key, s.name]))
  const source = (k) => `<a href="${esc(SOURCES[k][1])}" target="_blank" rel="noopener">${esc(SOURCES[k][0])}</a>`
  const rows = NEEDS.filter((n) => !filter || n.status === filter).map((n) => `<tr>
    <th scope="row">${esc(n.need)}<small>${esc(name[n.at])}</small></th>
    <td data-l="SAP provides">${esc(n.sap)}${n.src.length ? `<span class="src">${n.src.map(source).join('<br>')}</span>` : ''}</td>
    <td data-l="Left to your team">${esc(n.left)}</td><td data-l="We add">${esc(n.us)}</td>
    <td data-l="Result"><span class="tag s-${n.status}">${STATUS[n.status]}</span></td></tr>`)
  return `<div class="read">
    <div class="tally" aria-hidden="true">${Object.keys(STATUS).map((s) => `<div class="s-${s}" style="flex:${count(s)}">${count(s)}</div>`).join('')}</div>
    <div class="filters">${[['', 'All'], ...Object.entries(STATUS)].map(([k, t]) => `<button type="button" data-filter="${k}" aria-pressed="${k === filter}">${t} (${k ? count(k) : NEEDS.length})</button>`).join('')}</div>
    <table><thead><tr><th>Need</th><th>SAP provides</th><th>Left to your team</th><th>We add</th><th>Result</th></tr></thead><tbody>${rows.join('')}</tbody></table>
    <p class="note">Checked on ${CHECKED} against public SAP sources. “We found no SAP feature” means none in those sources, not proof that none exists. SAP’s roadmap can change. SAP product names are trademarks of SAP SE.</p></div>`
}

// ---------------------------------------------------------------- the map
// Every frame is drawn from a few numbers: spacing of the stations, camera, size, height of the line, how far the line is
// laid, the train, and how far each gap is revealed (0 whole track, 1 broken, 2 bridged). Slides only move these numbers.

const A = 0.24 // where the gap behind a station starts and ends, as a share of the spacing
const B = 0.62
let now = null
let goal = null
let frame = 0 // 0 = nothing is moving

function target() {
  const slide = SLIDES[at.slide]
  const W = svg.clientWidth || innerWidth
  const H = svg.clientHeight || 300
  const spacing = slide.cover ? W * 0.9 : slide.overview ? W / (STATIONS.length + 0.4) : clamp(W * 0.62, 300, 900)
  const size = slide.cover ? clamp(W / 800, 1.2, 1.8) : slide.overview ? (spacing < 70 ? 0.5 : 1) : spacing < 450 ? 0.75 : 1
  const drop = Math.min(52, spacing * 0.3, H * 0.2)
  const rise = Math.min(58, spacing * 0.19, H * 0.2)
  const tilt = spacing < 125
  const top = clamp(H * (tilt ? 0.3 : 0.4), rise + 40 * size, H - drop - 70)
  const stand = (56 * size) / spacing // on a wide map the train waits beside the station, not on it
  const t = slide.train ? slide.train(at.step) : 0
  return {
    spacing, size, drop, rise,
    camera: slide.cover ? W * 0.2 : slide.overview ? spacing * 0.7 : W * 0.24 - slide.station * spacing,
    top: $('map').offsetTop + top, // measured on the page, so the line glides when a slide makes the map lower
    low: Math.min(H - 14 - top, drop + (tilt ? 112 : 92)),
    laid: slide.cover ? 1 : last, // on the cover the first stretch runs off the screen: the rest is still to come
    train: slide.overview && !slide.cover ? t : t === last ? t - stand : Number.isInteger(t) ? t + stand : t,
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
  const thick = 16 * size
  const X = (u) => camera + u * sp
  const level = (i) => top + (i % 2 ? drop : 0)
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
  const line = (pts, attrs) => `<polyline points="${pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')}" fill="none" stroke-linejoin="round" ${attrs}/>`
  let out = ''

  // the open way back from Run to Requirements
  const back = clamp(reveal[last])
  if (back > 0) {
    const end = X(last + 0.42)
    out += line([[X(last), level(last)], [end, level(last)], [end, top + low], [X(-0.42), top + low], [X(-0.42), top], [X(0), top]], `stroke="var(--gap)" stroke-width="${thick * 0.6}" stroke-dasharray="${thick} ${thick * 0.8}" opacity="${back}"`)
  }
  STATIONS.forEach((s, i) => {
    if (i === last || laid <= i) return
    // a stretch of the line behind station i, only as far as it is laid
    const track = (us, attrs) => {
      const end = laid - i
      if (us[0] >= end) return ''
      return line(us.filter((u) => u < end).concat(Math.min(end, us.at(-1))).map((u) => [X(i + u), ground(i + u)]), attrs)
    }
    const blue = `stroke="var(--sap)" stroke-width="${thick}"`
    if (!bridged(i)) {
      out += track([0, 0.72, 0.9, 1], blue)
      return
    }
    const broken = clamp(reveal[i])
    const built = clamp(reveal[i] - 1)
    out += track([0, A], blue) + track([B, 0.72, 0.9, 1], blue)
    if (broken < 1) out += track([A - 0.005, B + 0.005], `${blue} opacity="${1 - broken}"`)
    if (broken > 0) out += track([A + 0.02, B - 0.02], `stroke="var(--gap)" stroke-width="${thick}" stroke-dasharray="${thick * 0.7} ${thick * 0.7}" opacity="${broken}"`)
    if (built > 0) {
      const from = A - 0.04
      const to = B + 0.04
      const cut = from + (to - from) * built
      const us = [from, from + ramp, to - ramp, to].filter((u) => u < cut).concat(cut)
      out += line(us.map((u) => [X(i + u), level(i) - arch(u)]), `stroke="var(--us)" stroke-width="${thick}" ${s.link === 'part' ? `stroke-dasharray="${thick * (sp < 250 ? 0.9 : 1.8)} ${thick * (sp < 250 ? 0.4 : 0.6)}"` : 'stroke-linecap="round"'}`)
    }
  })
  const r = 15 * size
  STATIONS.forEach((s, i) => {
    const x = X(i)
    const y = level(i)
    const there = i ? clamp((laid - i) * 5 + 1) : 1 // a station appears when the line reaches it
    if (x < -200 || x > W + 200 || !there) return
    const label = tilt
      ? `<text x="${x}" y="${y + r + 16}" font-size="14" transform="rotate(42 ${x} ${y + r + 16})">${s.name}</text>`
      : `<text x="${x}" y="${y + r * 1.2 + 26}" font-size="${sp > 250 ? 22 : 17}" text-anchor="middle">${s.name}</text>`
    out += `<g class="stop" data-stop="${s.key}" opacity="${there}"><circle cx="${x}" cy="${y}" r="${r + 10}" fill="transparent"/><circle class="dot" cx="${x}" cy="${y}" r="${r}" fill="#fff" stroke="var(--ink)" stroke-width="${r * 0.4}"/>${label}</g>`
  })
  // the train: two coaches that follow the track, in front of the stations
  const gap = (34 * size) / sp
  const park = sp < 250 ? clamp((train - last) * 10 + 1) : 0 // at the last station both coaches stand level
  const coach = (u, front) => {
    const v = clamp(u, 0, last)
    const y = ride(v) + (level(last) - ride(v)) * park
    const turn = ((Math.atan2(ride(v + 0.01) - ride(v - 0.01), 0.02 * sp) * 180) / Math.PI) * (1 - park)
    return `<g transform="translate(${X(u).toFixed(1)} ${y.toFixed(1)}) rotate(${turn.toFixed(1)}) translate(0 ${-(thick / 2 + 13 * size)}) scale(${size})"><rect x="-16" y="-13" width="32" height="26" rx="${front ? 9 : 5}" fill="var(--ink)" stroke="#fff" stroke-width="3" paint-order="stroke"/><rect x="-10" y="-7" width="8" height="8" rx="2" fill="#fff"/><rect x="2" y="-7" width="8" height="8" rx="2" fill="#fff"/></g>`
  }
  out += `<g class="train" data-at="${train.toFixed(2)}" opacity="${seen}">${coach(train - gap / 2, false)}${coach(train + gap / 2, true)}</g>`
  svg.innerHTML = out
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
  const hop = way < -0.9 || (back && way > 0.9) // never drive the whole line backwards: the train leaves and is there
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
    // the line is laid ahead of the train; when the cover comes back it stays until it is out of sight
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
let shown = -1

function show(how) {
  const slide = SLIDES[at.slide]
  const fresh = shown !== at.slide
  shown = at.slide
  document.body.classList.toggle('reading', !!slide.reading)
  $('head').innerHTML = slide.head(at.step)
  if (fresh) {
    $('foot').innerHTML = slide.foot(slide.station === undefined ? at.step : -1)
    $('foot').offsetHeight // the first panel rises from its hidden state
    $('stage').scrollTop = 0
  }
  // only switch what the step changes, so a panel that is already there stays still
  const on = [...$('foot').querySelectorAll('.panel')]
  on.forEach((p, i) => p.classList.toggle('on', i <= at.step))
  $('foot').querySelectorAll('.later').forEach((p, i) => p.classList.toggle('on', i < at.step))
  if (on.length && at.step > 0) on[at.step].scrollIntoView({ block: 'nearest', behavior: calm.matches ? 'auto' : 'smooth' })
  for (const b of $('stops').children) {
    if (b.dataset.stop === (slide.under || slide.key)) {
      b.setAttribute('aria-current', 'step')
      $('stops').scrollLeft = b.offsetLeft - ($('stops').clientWidth - b.offsetWidth) / 2 // small screens: the row scrolls
    } else b.removeAttribute('aria-current')
  }
  const done = SLIDES.slice(0, at.slide).reduce((n, s) => n + s.steps, at.step)
  $('bar').style.setProperty('--done', done / (total - 1))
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
  if (slide.cover) return 2500
  if (slide.reading) return 15000
  const text = slide.station === undefined ? $('head') : $('foot').querySelectorAll('.panel')[at.step]
  return clamp(2500 + text.textContent.length * 45, 4500, 10000) + (slide.key === 'route' && at.step !== 1 ? 2000 : 0)
}

let timer = 0
function play(on) {
  clearTimeout(timer)
  timer = 0
  if (on) {
    if (ended()) open('start')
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
  $('play').textContent = timer ? 'Pause' : ended() ? 'Play again' : 'Play'
}

const manual = (fn) => () => {
  play(false)
  fn()
}
const fullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.())

$('stops').innerHTML = SLIDES.filter((s) => !s.under).map((s) => `<button type="button" data-stop="${s.key}">${s.name}</button>`).join('')
$('next').onclick = manual(next)
$('prev').onclick = manual(prev)
$('play').onclick = () => play(!timer)
$('full').onclick = fullscreen
if (!document.fullscreenEnabled) $('full').style.display = 'none'
document.addEventListener('fullscreenchange', () => ($('full').textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen'))

document.addEventListener('click', (e) => {
  if (e.target.closest('[data-begin]')) play(true)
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
    $('foot').innerHTML = analysis()
    $('foot').querySelector(`[data-filter="${filter}"]`).focus()
  }
})

document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return
  const control = e.target.closest?.('button, a')
  const reading = SLIDES[at.slide].reading
  const scroll = reading && { ArrowDown: 80, ArrowUp: -80, ' ': control ? 0 : $('stage').clientHeight * (e.shiftKey ? -0.85 : 0.85) }[e.key]
  if (scroll) {
    play(false)
    $('stage').scrollBy({ top: scroll })
  } else if (e.key === 'ArrowRight' || e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey && !control && !reading)) manual(next)()
  else if (e.key === 'ArrowLeft' || e.key === 'PageUp') manual(prev)()
  else if (e.key === 'Home') manual(() => open('start'))()
  else if (e.key === 'End') manual(() => open('end'))()
  else if (e.key === 'f' || e.key === 'F') fullscreen()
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

if (!open(location.hash.slice(1), { jump: true })) show({ jump: true })
if (SLIDES[at.slide].cover) {
  now = { ...now, laid: 0 } // the first stretch of track is laid when the page opens
  move()
}
