// The files of SAP Integration Suite (Cloud Integration) as the AI reads them: an iFlow becomes its participants, adapters
// with their settings, steps and routes instead of thousands of lines of BPMN with a diagram; a message mapping becomes its
// field assignments; WSDL, XSD and EDMX their structure; externalized parameters are put next to the {{names}} that use
// them. An integration specification is written from these files (with or without a functional specification): they
// are the implementation, so the template's tables (sender, receiver, package, adapters, security material) can be
// filled with real values instead of guesses.
import { decodeEntities } from './html.js'

export const FILE_MARK = (path) => `=== FILE: ${path} ===`
const MARK = /^=== FILE: (.+) ===$/m

const extensionOf = (name) => /\.([^.\\/]+)$/.exec(String(name ?? ''))?.[1].toLowerCase() ?? ''
const baseName = (path) => String(path).split('/').pop()

/** The files of the request, with the files of an archive one by one. */
export function expandDocuments(documents) {
  const out = []
  for (const d of documents) {
    const text = String(d.extractedText ?? '')
    if (!text.startsWith('=== FILE: ')) {
      out.push({ fileName: d.fileName, text })
      continue
    }
    const parts = text.split(/^(=== FILE: .+ ===)$/m)
    for (let i = 1; i < parts.length; i += 2) out.push({ fileName: `${d.fileName}/${MARK.exec(parts[i])[1]}`, text: parts[i + 1].trim() })
  }
  return out
}

/** An integration specification: an iFlow is among the files. */
export const hasIflow = (files) => files.some((f) => extensionOf(f.fileName) === 'iflw' || /<bpmn2:collaboration[\s>]/.test(String(f.text).slice(0, 5000)))

// what the AI should read first: the specification, then the iFlow and its settings, then mappings, scripts, schemas
const ORDER = { iflw: 1, mf: 2, prop: 2, propdef: 3, mmap: 4, opmap: 4, xsl: 4, xslt: 4, groovy: 5, gsh: 5, js: 5, wsdl: 6, xsd: 6, edmx: 6 }
export const orderOf = (name) => ORDER[extensionOf(name)] ?? (/\.(docx|pdf|txt|md)$/i.test(name) ? 0 : 7)

/** Externalized parameters: name -> value, from parameters.prop. */
export function parametersOf(files) {
  const values = {}
  for (const f of files.filter((x) => extensionOf(x.fileName) === 'prop'))
    for (const line of f.text.split('\n')) {
      const m = /^\s*([^#!=:\s][^=:]*?)\s*[=:]\s*(.*)$/.exec(line)
      if (m) values[m[1].trim()] = m[2].trim().replace(/\\:/g, ':').replace(/\\=/g, '=')
    }
  return values
}

/** The text the AI gets for one file. */
export function artifactText(fileName, text, parameters = {}) {
  const ext = extensionOf(fileName)
  try {
    if (ext === 'iflw') return iflowSummary(text, parameters)
    if (ext === 'mmap') return mappingSummary(text)
    if (ext === 'wsdl' || ext === 'xsd' || ext === 'edmx') return schemaSummary(text)
    if (ext === 'propdef' || ext === 'opmap') return plainXml(text)
    if (ext === 'mf' || /MANIFEST\.MF$/i.test(fileName)) return text.replace(/\n /g, '')
  } catch {
    // a file that does not look as expected goes to the AI as it is
  }
  return text
}

// ------------------------------------------------------------------ iFlow

// settings that say nothing about the interface
const NOISE = /^(componentVersion|componentNS|ComponentNS|componentSWCVName|ComponentSWCVName|componentSWCVId|ComponentSWCVId|cmdVariantUri|activityType|subActivityType|TransportProtocolVersion|MessageProtocolVersion|transportProtocolVersion|messageProtocolVersion|Name|name|Vendor)$/
const TASKS = 'callActivity|serviceTask|startEvent|endEvent|intermediateCatchEvent|intermediateThrowEvent|exclusiveGateway|parallelGateway'

/** "<row><cell id='Name'>a</cell><cell>b</cell></row>" tables in a setting become "a | b; ..." */
const settingValue = (value) => {
  const v = decodeEntities(value).trim()
  if (!/<row>/.test(v)) return v.length > 600 ? `${v.slice(0, 600)}…` : v
  return [...v.matchAll(/<row>([\s\S]*?)<\/row>/g)]
    .map((r) => [...r[1].matchAll(/<cell[^>]*>([\s\S]*?)<\/cell>/g)].map((c) => decodeEntities(c[1]).trim()).filter(Boolean).join(' | '))
    .filter(Boolean)
    .join('; ')
    .slice(0, 1200)
}

function settingsOf(xml, from) {
  const rest = xml.slice(from, from + 300_000)
  const ext = /^\s*(?:<bpmn2:documentation[\s\S]*?<\/bpmn2:documentation>\s*)?<bpmn2:extensionElements>([\s\S]*?)<\/bpmn2:extensionElements>/.exec(rest)
  if (!ext) return {}
  const out = {}
  for (const m of ext[1].matchAll(/<ifl:property>\s*<key>([^<]*)<\/key>\s*<value>([\s\S]*?)<\/value>\s*<\/ifl:property>/g)) {
    const key = decodeEntities(m[1]).trim()
    const value = settingValue(m[2])
    if (key && value) out[key] = value
  }
  return out
}

/**
 * The iFlow in the order a developer reads it: name and settings, participants, adapters (sender and receiver channels),
 * the steps of each process, the routes. Externalized parameters ({{name}}) get their value from parameters.prop.
 */
export function iflowSummary(xml, parameters = {}) {
  if (!/<bpmn2:/.test(xml)) return xml
  const withValues = (v) => v.replace(/\{\{([^}]+)\}\}/g, (all, name) => (parameters[name.trim()] != null ? `${all} (= ${parameters[name.trim()]})` : all))
  const attr = (tag, name) => decodeEntities(new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? '')
  const names = new Map()
  for (const m of xml.matchAll(/<bpmn2:\w+\s[^>]*\bid="([^"]+)"[^>]*>/g)) names.set(m[1], attr(m[0], 'name') || m[1])
  const show = (settings, skip = []) =>
    Object.entries(settings)
      .filter(([k]) => !NOISE.test(k) && !skip.includes(k))
      .map(([k, v]) => `    ${k} = ${withValues(v)}`)
  const lines = []
  const tag = new RegExp(`<bpmn2:(collaboration|participant|messageFlow|process|subProcess|${TASKS}|sequenceFlow)\\b([^>]*?)(/?)>`, 'g')
  for (const m of xml.matchAll(tag)) {
    const [whole, type, , closed] = m
    const s = closed ? {} : settingsOf(xml, m.index + whole.length)
    const name = attr(whole, 'name')
    if (type === 'collaboration') lines.push(`Integration flow ${name || attr(whole, 'id')}`, ...show(s))
    else if (type === 'participant') lines.push(`Participant ${name} (${attr(whole, 'ifl:type') || 'participant'})`)
    else if (type === 'messageFlow') {
      const kind = [s.ComponentType, s.Direction].filter(Boolean).join(', ')
      lines.push(`Adapter ${name}${kind ? ` (${kind})` : ''}: ${names.get(attr(whole, 'sourceRef')) ?? attr(whole, 'sourceRef')} -> ${names.get(attr(whole, 'targetRef')) ?? attr(whole, 'targetRef')}`, ...show(s, ['ComponentType', 'Direction']))
    } else if (type === 'process' || type === 'subProcess') lines.push('', `${type === 'subProcess' ? (s.activityType === 'ErrorEventSubProcessTemplate' ? 'Exception subprocess' : 'Subprocess') : 'Process'} ${name}`, ...show(s))
    else if (type === 'sequenceFlow') {
      const condition = s.expression ? ` when ${s.expression}` : ''
      if (name || condition) lines.push(`  Route ${names.get(attr(whole, 'sourceRef'))} -> ${names.get(attr(whole, 'targetRef'))}${name ? ` "${name}"` : ''}${condition}`)
      else lines.push(`  Flow ${names.get(attr(whole, 'sourceRef'))} -> ${names.get(attr(whole, 'targetRef'))}`)
    } else {
      const kind = [s.activityType, s.subActivityType].filter(Boolean).join('/') || type
      lines.push(`  Step ${name || attr(whole, 'id')} (${kind})`, ...show(s).map((l) => `  ${l}`))
    }
  }
  return lines.length ? lines.join('\n').trim() : xml
}

// ------------------------------------------------------------------ message mapping

/** The elements between a start tag at "from" and its end tag. */
function elementAt(xml, from, name) {
  const re = new RegExp(`<(/?)${name}\\b[^>]*?(/?)>`, 'g')
  re.lastIndex = from
  let depth = 0
  for (let m; (m = re.exec(xml)); ) {
    if (m[2]) {
      if (depth === 0) return xml.slice(from, re.lastIndex)
    } else if (m[1]) {
      if (--depth === 0) return xml.slice(from, re.lastIndex)
    } else depth++
  }
  return xml.slice(from)
}

const shortPath = (path) => decodeEntities(path).replace(/\b\w+:/g, '')

/** A message mapping: every target field with the source fields and functions it is made from. */
export function mappingSummary(xml) {
  const lines = []
  const refs = [...new Set([...xml.matchAll(/[\w./-]+\.(?:xsd|wsdl|edmx)\b/g)].map((m) => baseName(m[0])))]
  if (refs.length) lines.push(`Structures: ${refs.join(', ')}`)
  for (const m of xml.matchAll(/<brick\b[^>]*\btype="Dst"[^>]*>/g)) {
    const brick = elementAt(xml, m.index, 'brick')
    const target = shortPath(/\bpath="([^"]*)"/.exec(m[0])?.[1] ?? '?')
    const sources = [...new Set([...brick.matchAll(/<brick\b[^>]*\btype="Src"[^>]*>/g)].map((b) => shortPath(/\bpath="([^"]*)"/.exec(b[0])?.[1] ?? '')).filter(Boolean))]
    const functions = [...new Set([...brick.matchAll(/\bfname="([^"]+)"/g)].map((f) => f[1]))]
    const constants = [...brick.matchAll(/<brick\b[^>]*\btype="Const"[^>]*>/g)].map((c) => /\bvalue="([^"]*)"/.exec(c[0])?.[1]).filter((v) => v != null)
    lines.push(`${target} <- ${sources.join(', ') || (constants.length ? `constant ${constants.map((c) => `"${decodeEntities(c)}"`).join(', ')}` : '(no source)')}${functions.length ? ` [${functions.join(', ')}]` : ''}`)
  }
  return lines.length > (refs.length ? 1 : 0) ? lines.join('\n') : plainXml(xml)
}

// ------------------------------------------------------------------ WSDL, XSD, EDMX

const STRUCTURE = /^(element|attribute|complexType|simpleType|enumeration|operation|message|part|portType|binding|service|port|address|input|output|fault|import|include|EntityType|ComplexType|Property|NavigationProperty|EntitySet|EntityContainer|FunctionImport|Function|Action|Key|PropertyRef|Association|Parameter|ReturnType|EnumType|Member|Schema|schema)$/
const SHOWN = ['name', 'Name', 'type', 'Type', 'ref', 'minOccurs', 'maxOccurs', 'use', 'base', 'value', 'Nullable', 'MaxLength', 'Precision', 'Scale', 'location', 'schemaLocation', 'soapAction', 'element', 'message', 'EntityType', 'ReturnType', 'Namespace', 'targetNamespace']

/** The structure of a WSDL, XSD or EDMX file: one line per element, indented as it is nested. */
export function schemaSummary(xml) {
  const lines = []
  let depth = 0
  for (const m of xml.matchAll(/<(\/?)([\w.-]+:)?([\w.-]+)\b([^>]*?)(\/?)>/g)) {
    const [, close, , name, attrs, selfClose] = m
    if (close) {
      depth = Math.max(0, depth - 1)
      continue
    }
    if (STRUCTURE.test(name)) {
      const shown = SHOWN.map((a) => [a, new RegExp(`\\s${a}="([^"]*)"`).exec(attrs)?.[1]]).filter(([, v]) => v != null)
      lines.push(`${'  '.repeat(Math.min(depth, 12))}${name}${shown.length ? ' ' + shown.map(([a, v]) => (a === 'name' || a === 'Name' ? decodeEntities(v) : `${a}=${decodeEntities(v)}`)).join(' ') : ''}`)
    }
    if (!selfClose && !/^\?|^!/.test(name)) depth++
    if (lines.length > 1500) break
  }
  return lines.length ? lines.join('\n') : xml
}

/** The texts of an XML file, one per line. */
export const plainXml = (xml) =>
  decodeEntities(
    String(xml)
      .replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->/g, '')
      .replace(/<\/?[\w:.-]+[^>]*>/g, '\n'),
  )
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n')

/** The rules for the AI when it writes the specification of an integration. */
export const INTEGRATION_NOTE = [
  'KIND OF SPECIFICATION: the technical specification (interface design document) of an integration in SAP Integration Suite, Cloud Integration.',
  'The integration files among the sources are the implementation itself: the iFlow (participants, adapters with their settings, steps, routes, exception subprocess), message mappings, scripts, WSDL / XSD / EDMX structures, externalized parameters (parameters.prop, parameters.propdef) and MANIFEST.MF.',
  'Take from them, exactly as named there: sender and receiver systems, adapter types and directions, protocols, addresses and paths, authentication and credential names, package, artifact name (Bundle-Name), artifact ID (Bundle-SymbolicName) and version, every step in its order with its type, mappings (source and target structures, field rules), scripts and what they do, security material, error handling, retries and logging.',
  'A value written as {{name}} is an externalized parameter: give its value when the sources have it, otherwise the parameter name.',
  'A functional specification, when there is one, gives the purpose and business context. Where neither gives a value (for example frequency, volume, contact persons), leave that cell empty or write "To be confirmed".',
].join('\n')
