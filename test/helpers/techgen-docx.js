// Small Word documents for the TechGen tests.
import { zipSync, strToU8 } from 'fflate'

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
const XML = '<?xml version="1.0" encoding="UTF-8"?>'
const PKG = 'http://schemas.openxmlformats.org/package/2006'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const WML = 'application/vnd.openxmlformats-officedocument.wordprocessingml'
export const style = (id, name, more = '') => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/>${more}<w:rPr><w:b/></w:rPr></w:style>`

/** Style ids as a German Word writes them. */
export const STYLES = { h1: 'berschrift1', h2: 'berschrift2' }
export const p = (text, styleId) => `<w:p>${styleId ? `<w:pPr><w:pStyle w:val="${styleId}"/></w:pPr>` : ''}<w:r><w:t>${text}</w:t></w:r></w:p>`
export const row = (...cells) => `<w:tr>${cells.map((c) => `<w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr>${p(c)}</w:tc>`).join('')}</w:tr>`
export const table = (rows) => `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/></w:tblGrid>${rows}</w:tbl>`

const field = (type) => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`
export const TEMPLATE_BODY = [
  '<w:p><w:r><w:t>{{TI</w:t></w:r><w:r><w:t>TLE}}</w:t></w:r></w:p>',
  p('Version: 0.1'),
  p('{{RICEF ID}}'),
  table(row('Client', '') + row('Reviewer', 'Jane')),
  p('Change History', STYLES.h1),
  table(row('Version', 'Change') + row('', '')),
  p('Contents'),
  `<w:p>${field('begin')}<w:r><w:instrText xml:space="preserve"> TOC \\o "1-3" </w:instrText></w:r>${field('separate')}<w:r><w:t>Purpose 3</w:t></w:r></w:p>`,
  `<w:p>${field('end')}</w:p>`,
  p('Purpose', STYLES.h1),
  p('Sample text'),
  p('Field Mapping', STYLES.h2),
  table(row('Source', 'Target') + row('', '')),
].join('')

/**
 * options.styles: the w:style elements (default: German heading styles); options.settings: the content of
 * word/settings.xml, which Word always writes (left out by default).
 */
export const docx = (body, { styles = style(STYLES.h1, 'heading 1') + style(STYLES.h2, 'heading 2'), settings } = {}) => {
  const files = {
    '[Content_Types].xml': `${XML}<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${WML}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${WML}.styles+xml"/><Override PartName="/word/header1.xml" ContentType="${WML}.header+xml"/></Types>`,
    '_rels/.rels': `${XML}<Relationships xmlns="${PKG}/relationships"><Relationship Id="r1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/_rels/document.xml.rels': `${XML}<Relationships xmlns="${PKG}/relationships"><Relationship Id="r1" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="r2" Type="${REL}/header" Target="header1.xml"/></Relationships>`,
    'word/styles.xml': `${XML}<w:styles ${NS}>${styles}</w:styles>`,
    ...(settings != null && { 'word/settings.xml': `${XML}<w:settings ${NS}>${settings}</w:settings>` }),
    'word/header1.xml': `${XML}<w:hdr ${NS}>${p('{{TITLE}}')}</w:hdr>`,
    'word/document.xml': `${XML}<w:document ${NS} xmlns:r="${REL}"><w:body>${body}<w:sectPr><w:headerReference w:type="default" r:id="r2"/><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>`,
  }
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])), { mtime: '2026-01-01' }))
}
