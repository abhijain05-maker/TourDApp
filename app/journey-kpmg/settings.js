// Settings: change the texts of the presentation without touching code. Four tabs: the gap analysis (add, change,
// remove, reorder needs), the stations (the texts of each slide), the sources (the links under a need), general.
// Nothing is applied while you type: Save stores the changes in this browser and reloads the page; Cancel drops them.
import { STATIONS, NEEDS, SOURCES, CHECKED, APPS, RESULTS, edited, save, reset, clean, dataFile } from './content.js'

const RESULT = { sap: 'SAP covers it', covered: 'We close it', partial: 'Partly closed', open: 'Still open' }
const LINK = {
  bridge: 'Gap, closed by our bridge',
  part: 'Gap, our bridge is partly built',
  none: 'No gap: SAP’s line is whole',
  loop: 'Not bridged yet (the open way back)',
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const opts = (pairs, value) => pairs.map(([k, t]) => `<option value="${esc(k)}" ${k === value ? 'selected' : ''}>${esc(t)}</option>`).join('')

let dlg = null
let draft = null
let tab = 'needs'
let station = 0
let find = ''
let findAt = ''
let dirty = false
let resetArmed = false

const current = () => JSON.parse(JSON.stringify({ CHECKED, SOURCES, STATIONS, NEEDS }))

export function openSettings() {
  if (!dlg) build()
  draft = current()
  dirty = false
  resetArmed = false
  render()
  dlg.showModal()
}

function build() {
  dlg = document.createElement('dialog')
  dlg.className = 'settings'
  dlg.setAttribute('aria-labelledby', 'set-title')
  dlg.innerHTML = `
    <header class="set-head">
      <div><h2 id="set-title">Settings</h2>
        <p>Change what the presentation says. Your changes are kept in this browser${edited ? ' (this browser already has changes)' : ''}. To keep them for everyone, use <b>Download data.js</b> under General.</p></div>
      <button type="button" class="set-x" data-act="cancel" aria-label="Close without saving">✕</button>
    </header>
    <nav class="set-tabs" role="tablist">
      ${[['needs', 'Gap analysis'], ['stations', 'Stations'], ['sources', 'Sources'], ['general', 'General']]
        .map(([k, t]) => `<button type="button" role="tab" data-tab="${k}">${t}</button>`).join('')}
    </nav>
    <div class="set-body"></div>
    <footer class="set-foot">
      <span class="set-msg" aria-live="polite"></span>
      <button type="button" class="ghost" data-act="cancel">Cancel</button>
      <button type="button" class="primary" data-act="save">Save and apply</button>
    </footer>
    <input type="file" accept=".json,application/json" hidden data-import>`
  document.body.append(dlg)
  dlg.addEventListener('input', edit)
  dlg.addEventListener('change', edit)
  dlg.addEventListener('click', click)
  // Escape with unsaved changes: keep the panel open and say how to leave
  dlg.addEventListener('cancel', (e) => {
    if (!dirty) return
    e.preventDefault()
    msg('You have unsaved changes: Save and apply, or Cancel to drop them.')
  })
  dlg.querySelector('[data-import]').addEventListener('change', importFile)
}

function msg(text) {
  dlg.querySelector('.set-msg').textContent = text
}
function touched() {
  dirty = true
  msg('Unsaved changes')
}

// ---------------------------------------------------------------- the tabs

function render() {
  for (const b of dlg.querySelectorAll('[data-tab]')) b.setAttribute('aria-selected', b.dataset.tab === tab)
  const body = dlg.querySelector('.set-body')
  const top = body.scrollTop
  body.innerHTML = { needs, stations, sources, general }[tab]()
  body.scrollTop = top
  msg(dirty ? 'Unsaved changes' : '')
}

const stationOpts = (value) => opts(draft.STATIONS.map((s) => [s.key, s.name]), value)
const field = (label, input, wide = '') => `<label class="f ${wide}"><span>${label}</span>${input}</label>`
const area = (k, v, rows = 3, ph = '') => `<textarea data-k="${k}" rows="${rows}" placeholder="${esc(ph)}">${esc(v)}</textarea>`
const lines = (k, v, ph = 'One point per line') => `<textarea data-lines="${k}" rows="${Math.max(3, v.length + 1)}" placeholder="${esc(ph)}">${esc(v.join('\n'))}</textarea>`

function needs() {
  const N = draft.NEEDS
  const shown = N.map((n, i) => [n, i]).filter(([n]) => (!findAt || n.at === findAt) && (!find || JSON.stringify(n).toLowerCase().includes(find.toLowerCase())))
  const srcKeys = Object.keys(draft.SOURCES)
  return `<div class="set-tools">
      <input type="search" data-find placeholder="Find a need" value="${esc(find)}" aria-label="Find a need">
      <select data-find-at aria-label="Station"><option value="">All stations</option>${stationOpts(findAt)}</select>
      <button type="button" class="primary" data-act="add-need">+ Add a need</button>
    </div>
    <p class="hint">${N.length} needs${shown.length < N.length ? `, ${shown.length} shown` : ''}. The numbers and headings of the gap analysis are counted from this list.</p>
    <ol class="needs">${shown.map(([n, i]) => `<li class="need s-${n.status}" data-need="${i}">
      <div class="need-top">
        ${field('Need', `<input data-k="NEEDS.${i}.need" value="${esc(n.need)}">`, 'grow')}
        ${field('Station', `<select data-k="NEEDS.${i}.at">${stationOpts(n.at)}</select>`)}
        ${field('Result', `<select data-k="NEEDS.${i}.status">${opts(RESULTS.map((r) => [r, RESULT[r]]), n.status)}</select>`)}
        <div class="ops">
          <button type="button" data-act="up" data-i="${i}" aria-label="Move up" title="Move up" ${i === 0 ? 'disabled' : ''}>↑</button>
          <button type="button" data-act="down" data-i="${i}" aria-label="Move down" title="Move down" ${i === N.length - 1 ? 'disabled' : ''}>↓</button>
          <button type="button" class="danger" data-act="del-need" data-i="${i}">Remove</button>
        </div>
      </div>
      <div class="need-cols">
        ${field('SAP provides', area(`NEEDS.${i}.sap`, n.sap))}
        ${field('Left to your team', area(`NEEDS.${i}.left`, n.left))}
        ${field('We add', area(`NEEDS.${i}.us`, n.us))}
      </div>
      <div class="srcs"><span class="lbl">Sources</span>${n.src.map((k) => `<span class="src-chip">${esc(draft.SOURCES[k][0])}<button type="button" data-act="unsrc" data-i="${i}" data-key="${esc(k)}" aria-label="Remove source ${esc(draft.SOURCES[k][0])}">✕</button></span>`).join('')}
        ${srcKeys.length > n.src.length ? `<select data-addsrc="${i}" aria-label="Add a source"><option value="">+ Add a source</option>${opts(srcKeys.filter((k) => !n.src.includes(k)).map((k) => [k, draft.SOURCES[k][0]]), '')}</select>` : ''}
        ${n.src.length ? '' : '<span class="none">none yet</span>'}</div>
    </li>`).join('')}</ol>
    ${shown.length ? '' : '<p class="hint">No need matches.</p>'}`
}

function stations() {
  const s = draft.STATIONS[station]
  const k = `STATIONS.${station}`
  return `<div class="st-wrap">
    <div class="st-list" role="list">${draft.STATIONS.map((x, i) => `<button type="button" data-station="${i}" aria-current="${i === station}"><b>${String(i + 1).padStart(2, '0')}</b>${esc(x.name)}</button>`).join('')}</div>
    <div class="st-form">
      <div class="two">
        ${field('Name on the map', `<input data-k="${k}.name" value="${esc(s.name)}">`)}
        ${field('On the map', `<select data-k="${k}.link">${opts(Object.entries(LINK), s.link)}</select>`)}
      </div>
      ${field('Slide title', `<input data-k="${k}.title" value="${esc(s.title)}">`)}
      ${field('SAP provides (card 1)', lines(`${k}.sap`, s.sap))}
      <div class="two">
        ${field('Title of card 2', `<input data-k="${k}.gapTitle" value="${esc(s.gapTitle || '')}" placeholder="Left to your team">`)}
        ${field('Link in card 3', `<select data-k="${k}.app"><option value="">No link</option>${opts(Object.entries(APPS).map(([a, v]) => [a, v[0]]), s.app)}</select>`)}
      </div>
      ${field('Left to your team (card 2)', lines(`${k}.gap`, s.gap))}
      ${field('We add (card 3)', lines(`${k}.us`, s.us))}
    </div></div>`
}

function sources() {
  const used = (k) => draft.NEEDS.filter((n) => n.src.includes(k)).length
  return `<div class="set-tools"><span class="hint">The links shown under “SAP provides” in the gap analysis. Tick them per need in the Gap analysis tab.</span>
      <button type="button" class="primary" data-act="add-source">+ Add a source</button></div>
    <div class="src-rows">${Object.entries(draft.SOURCES).map(([key, [name, url]]) => `<div class="src-row">
      ${field('Name', `<input data-k="SOURCES.${key}.0" value="${esc(name)}">`, 'grow')}
      ${field('Link', `<input type="url" data-k="SOURCES.${key}.1" value="${esc(url)}" placeholder="https://">`, 'grow')}
      <span class="used">${used(key)} ${used(key) === 1 ? 'need' : 'needs'}</span>
      <button type="button" class="danger" data-act="del-source" data-key="${esc(key)}">Remove</button></div>`).join('') || '<p class="hint">No sources.</p>'}</div>`
}

function general() {
  return `${field('Checked on (shown under the gap analysis)', `<input data-k="CHECKED" value="${esc(draft.CHECKED)}">`)}
    <section class="box"><h3>Keep and share your changes</h3>
      <p>Save keeps the changes in this browser only. To move them to another computer, export them here and import them there. To change the page for everyone, download data.js and put it in place of <code>app/journey-kpmg/data.js</code>.</p>
      <div class="btns">
        <button type="button" data-act="export">Export changes (.json)</button>
        <button type="button" data-act="import">Import changes</button>
        <button type="button" data-act="download">Download data.js</button>
      </div></section>
    <section class="box"><h3>Start again</h3>
      <p>Drops every change made in this browser and shows the original texts of data.js again.</p>
      <div class="btns"><button type="button" class="danger" data-act="reset">${resetArmed ? 'Click again to reset' : 'Reset to the original'}</button></div></section>`
}

// ---------------------------------------------------------------- editing

function set(path, value) {
  const parts = path.split('.')
  let o = draft
  for (const p of parts.slice(0, -1)) o = o[p]
  o[parts.at(-1)] = value
}

function edit(e) {
  const t = e.target
  if (t.matches('[data-find]')) {
    if (e.type !== 'input') return
    find = t.value
    rerenderList()
    return
  }
  if (t.matches('[data-find-at]')) {
    if (e.type !== 'change') return
    findAt = t.value
    render()
    return
  }
  if (t.matches('[data-k]')) {
    set(t.dataset.k, t.value)
    // the colour of a need follows its result
    if (t.dataset.k.endsWith('.status')) t.closest('.need').className = `need s-${t.value}`
  } else if (t.matches('[data-lines]')) set(t.dataset.lines, t.value.split('\n'))
  else if (t.matches('[data-addsrc]')) {
    if (e.type !== 'change' || !t.value) return
    draft.NEEDS[t.dataset.addsrc].src.push(t.value)
    touched()
    return render()
  } else return
  if (t.dataset.k?.match(/^STATIONS\.\d+\.name$/)) dlg.querySelector(`[data-station="${station}"]`).lastChild.textContent = t.value
  touched()
}

// typing in the search box keeps its focus: only the list below it is drawn again
function rerenderList() {
  const box = dlg.querySelector('[data-find]')
  const at = box.selectionStart
  render()
  const again = dlg.querySelector('[data-find]')
  again.focus()
  again.setSelectionRange(at, at)
}

function click(e) {
  const b = e.target.closest('button')
  if (!b) return
  if (b.dataset.tab) {
    tab = b.dataset.tab
    resetArmed = false
    dlg.querySelector('.set-body').scrollTop = 0
    return render()
  }
  if (b.dataset.station) {
    station = Number(b.dataset.station)
    return render()
  }
  const i = Number(b.dataset.i)
  const N = draft.NEEDS
  switch (b.dataset.act) {
    case 'cancel':
      dlg.close()
      return
    case 'save':
      save(draft)
      dlg.close()
      location.reload()
      return
    case 'add-need': {
      find = ''
      N.push({ at: findAt || draft.STATIONS[0].key, need: 'New need', sap: '', left: '', us: '', status: 'open', src: [] })
      touched()
      render()
      const input = dlg.querySelector(`[data-k="NEEDS.${N.length - 1}.need"]`)
      input.scrollIntoView({ block: 'center' })
      input.select()
      return
    }
    case 'del-need':
      N.splice(i, 1)
      break
    case 'up':
    case 'down': {
      const j = b.dataset.act === 'up' ? i - 1 : i + 1
      if (j < 0 || j >= N.length) return
      ;[N[i], N[j]] = [N[j], N[i]]
      break
    }
    case 'add-source':
      draft.SOURCES[`src${Date.now().toString(36)}`] = ['New source', '']
      touched()
      render()
      dlg.querySelector('.src-row:last-child input').select()
      return
    case 'unsrc':
      N[i].src = N[i].src.filter((k) => k !== b.dataset.key)
      break
    case 'del-source':
      delete draft.SOURCES[b.dataset.key]
      for (const n of N) n.src = n.src.filter((k) => k !== b.dataset.key)
      break
    case 'export':
      download('journey-kpmg-content.json', JSON.stringify(clean(draft), null, 2), 'application/json')
      return
    case 'import':
      dlg.querySelector('[data-import]').click()
      return
    case 'download':
      download('data.js', dataFile(draft), 'text/javascript')
      msg('data.js downloaded. Put it in place of app/journey-kpmg/data.js.')
      return
    case 'reset':
      if (!resetArmed) {
        resetArmed = true
        return render()
      }
      reset()
      dlg.close()
      location.reload()
      return
    default:
      return
  }
  touched()
  render()
}

function download(name, text, type) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

async function importFile(e) {
  const file = e.target.files[0]
  e.target.value = ''
  if (!file) return
  try {
    draft = clean(JSON.parse(await file.text()))
    touched()
    render()
    msg(`Imported ${file.name}. Press Save and apply to use it.`)
  } catch (err) {
    msg(`Could not import ${file.name}: ${err.message}`)
  }
}
