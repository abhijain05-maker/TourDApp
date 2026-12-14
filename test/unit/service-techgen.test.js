import cds from '@sap/cds'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { unzipSync, strFromU8 } from 'fflate'
import { registerProvider, getProvider } from '../../srv/lib/llm/provider.js'
import { docx, TEMPLATE_BODY } from '../helpers/techgen-docx.js'

const { GET, POST, DELETE } = cds.test(import.meta.dirname + '/../..')
const T = '/odata/v4/techgen'
const A = '/odata/v4/techgen-admin'
const b64 = (s) => Buffer.from(s).toString('base64')
const fails = (p) =>
  p.then(
    () => 'unexpected success',
    (e) => `${e.response?.status} ${e.response?.data?.error?.message}`,
  )

describe('TechGen service', () => {
  const originals = ['gemini', 'sap-ai-core'].map(getProvider)
  const word = docx(TEMPLATE_BODY)
  const calls = []
  let guideline, template, request, answer

  const finished = async () => {
    for (let i = 0; i < 100; i++) {
      const r = (await GET(`${T}/GenerationRequests(${request.ID})`)).data
      if (r.status !== 'InProgress') return r
      await new Promise((ok) => setTimeout(ok, 50))
    }
    throw new Error('still running')
  }
  const versions = async () => (await GET(`${T}/GeneratedSpecs?$filter=request_ID eq ${request.ID}&$orderby=version`)).data.value

  beforeAll(() => {
    answer = () => ({
      text: JSON.stringify({ htmlContent: '<h1>Orders</h1><h2>Purpose</h2><p>Creates a sales order for every web order.</p>', tables: [], placeholders: { RICEF_ID: 'E-001' } }),
      usage: { inputTokens: 5, outputTokens: 7 },
    })
    for (const id of ['gemini', 'sap-ai-core'])
      registerProvider({ id, label: id, isConfigured: () => true, defaultModel: () => (id === 'gemini' ? 'gemini-test' : null), complete: async (r) => (calls.push({ id, ...r }), answer()) })
  })
  afterAll(() => originals.forEach(registerProvider))

  it('offers the AI services that are set up', async () => {
    const { value } = (await GET(`${T}/aiProviders()`)).data
    expect(value).toEqual([
      { id: 'gemini', label: 'gemini', model: 'gemini-test', isDefault: true },
      { id: 'sap-ai-core', label: 'sap-ai-core', model: 'gpt-4o', isDefault: false },
    ])
  })

  it('stores guidelines with their parts and a Word template with its structure', async () => {
    guideline = (await POST(`${A}/Guidelines`, { name: 'CAP rules', fileName: 'cap.txt', content: b64('Entities are named in plural. Every service checks roles.') })).data
    expect(guideline.chunkCount).toBe(1)
    template = (await POST(`${A}/WordTemplates`, { name: 'ACME', fileName: 'acme.docx', content: word.toString('base64') })).data
    expect(JSON.parse(template.profile).sections[0].title).toBe('Purpose')
    const file = (await GET(`${A}/downloadWordTemplate(ID=${template.ID})`)).data
    expect(file.contentBase64).toBe(word.toString('base64'))
    expect(await fails(POST(`${A}/WordTemplates`, { name: 'x', fileName: 'x.docx', content: b64('no') }))).toMatch(/^400 This is not a Word file/)
    expect(await fails(POST(`${A}/Guidelines`, { name: 'x', fileName: 'x.doc', content: b64('no') }))).toMatch(/^400 x.doc is an old Word format/)
  })

  it('generates with Gemini, then again with SAP AI Core', async () => {
    request = (await POST(`${T}/GenerationRequests`, { title: 'Web orders', wordTemplate_ID: template.ID, status: 'Completed' })).data
    expect(request.status).toBe('Draft')
    await POST(`${T}/RequestGuidelines`, { request_ID: request.ID, guideline_ID: guideline.ID, sequenceNo: 1 })
    await POST(`${T}/InputDocuments`, { request_ID: request.ID, fileName: 'fs.txt', content: b64('A web order becomes a sales order.'), sequenceNo: 1 })
    await POST(`${T}/generateTechSpec`, { requestId: request.ID, provider: 'gemini' })
    expect(await finished()).toMatchObject({ status: 'Completed', aiProvider: 'gemini' })
    expect(calls[0]).toMatchObject({ id: 'gemini', model: 'gemini-test' })
    expect(calls[0].messages[0].content).toContain('A web order becomes a sales order.')
    expect(calls[0].messages[0].content).toContain('Entities are named in plural.')

    // the template has a section "Field Mapping" that the AI left out twice
    const [v1] = await versions()
    expect(v1.html).toContain('<h3>Field Mapping</h3><p>To be confirmed.</p>')
    expect(v1.notes).toContain('Field Mapping')
    calls.length = 1
    answer = () => ({ text: JSON.stringify({ changes: [{ action: 'add', after: 'S2', html: '<h2>Interface</h2><p>An OData service.</p>' }] }) })
    await POST(`${T}/regenerateTechSpec`, { requestId: request.ID, generatedSpecId: v1.ID, refinementInstruction: 'Add an interface', provider: 'sap-ai-core' })
    await finished()
    expect(calls[1]).toMatchObject({ id: 'sap-ai-core', model: 'gpt-4o' })
    expect(calls[1].messages[0].content).toContain('Creates a sales order for every web order.')
    expect(calls[1].messages[0].content).toContain('Add an interface')
    expect((await versions())[1]).toMatchObject({ html: `${v1.html}<h2>Interface</h2><p>An OData service.</p>`, changes: 'Added: Interface', fill: v1.fill })
    expect((await versions()).map((v) => [v.version, v.isLatest, v.provider, v.modelName])).toEqual([
      [1, false, 'gemini', 'gemini-test'],
      [2, true, 'sap-ai-core', 'gpt-4o'],
    ])
  })

  it('keeps the versions when the AI fails and says why', async () => {
    answer = () => {
      throw new Error('Gemini rate limit or quota reached; try again later')
    }
    await POST(`${T}/regenerateTechSpec`, { requestId: request.ID })
    expect(await finished()).toMatchObject({ status: 'Failed', errorMessage: 'Gemini rate limit or quota reached; try again later' })
    expect(await versions()).toHaveLength(2)
    expect(await fails(POST(`${T}/generateTechSpec`, { requestId: request.ID, provider: 'rules' }))).toMatch(/^400 The AI "rules" is not set up/)
  })

  it('changes a version with files attached to the change, and drops them when the change fails', async () => {
    const own = (await POST(`${T}/GenerationRequests`, { title: 'Quotes', wordTemplate_ID: template.ID })).data
    const done = async () => {
      for (let i = 0; i < 100; i++) {
        const r = (await GET(`${T}/GenerationRequests(${own.ID})`)).data
        if (r.status !== 'InProgress') return r
        await new Promise((ok) => setTimeout(ok, 50))
      }
      throw new Error('still running')
    }
    const files = async () => (await GET(`${T}/InputDocuments?$filter=request_ID eq ${own.ID}&$select=fileName&$orderby=sequenceNo`)).data.value.map((d) => d.fileName)
    const attach = async (fileName, text, sequenceNo) => (await POST(`${T}/InputDocuments`, { request_ID: own.ID, fileName, content: b64(text), sequenceNo })).data.ID
    await POST(`${T}/RequestGuidelines`, { request_ID: own.ID, guideline_ID: guideline.ID, sequenceNo: 1 })
    await attach('fs.txt', 'Quotes go to SAP.', 1)
    answer = () => ({ text: JSON.stringify({ htmlContent: '<h1>Quotes</h1><h2>Purpose</h2><p>Every quote of the shop is sent to SAP as a sales quotation.</p>' }) })
    await POST(`${T}/generateTechSpec`, { requestId: own.ID })
    await done()
    const [v1] = (await GET(`${T}/GeneratedSpecs?$filter=request_ID eq ${own.ID}`)).data.value

    // another request's file cannot be attached
    const other = (await GET(`${T}/InputDocuments?$filter=request_ID eq ${request.ID}&$top=1`)).data.value[0]
    expect(await fails(POST(`${T}/regenerateTechSpec`, { requestId: own.ID, generatedSpecId: v1.ID, refinementInstruction: 'x', newDocuments: [other.ID] }))).toMatch(/^400 An attached file/)

    const first = calls.length
    const id = await attach('errors.txt', 'Error Q1: the customer is blocked.', 2)
    answer = () => ({ text: JSON.stringify({ changes: [{ action: 'add', after: 'S2', html: '<h2>Errors</h2><p>Q1: the customer is blocked.</p>' }] }) })
    await POST(`${T}/regenerateTechSpec`, { requestId: own.ID, generatedSpecId: v1.ID, refinementInstruction: 'Add the errors', newDocuments: [id] })
    expect(await done()).toMatchObject({ status: 'Completed' })
    const prompt = calls[first].messages[0].content
    expect(prompt).toMatch(/FUNCTIONAL SPECIFICATION[\s\S]*Quotes go to SAP\.[\s\S]*FILES ATTACHED TO THIS CHANGE[\s\S]*Error Q1: the customer is blocked\./)
    const v2 = (await GET(`${T}/GeneratedSpecs?$filter=request_ID eq ${own.ID} and version eq 2`)).data.value[0]
    expect(v2.changes).toBe('Added: Errors\nWritten with the attached files: errors.txt')
    // the file stays: a later rewrite uses it too
    expect(await files()).toEqual(['fs.txt', 'errors.txt'])

    const failing = await attach('wrong.txt', 'Nothing.', 3)
    answer = () => {
      throw new Error('Gemini rate limit or quota reached; try again later')
    }
    await POST(`${T}/regenerateTechSpec`, { requestId: own.ID, generatedSpecId: v2.ID, refinementInstruction: 'Use it', newDocuments: [failing] })
    expect(await done()).toMatchObject({ status: 'Failed' })
    expect(await files()).toEqual(['fs.txt', 'errors.txt'])

    // a screenshot: the AI writes down what it shows when it is uploaded, the picture goes with the prompt
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64')
    const before = calls.length
    answer = () => ({ text: JSON.stringify({ text: 'Fiori app Manage Quotes\nError Q7 | Price missing' }) })
    const shot = (await POST(`${T}/InputDocuments`, { request_ID: own.ID, fileName: 'screenshot-1.png', content: png.toString('base64'), sequenceNo: 4 })).data
    expect(calls[before].messages[0].images).toEqual([{ mimeType: 'image/png', data: png.toString('base64') }])
    const stored = (await GET(`${T}/InputDocuments(${shot.ID})?$select=extractedText`)).data
    expect(stored.extractedText).toBe('[Screenshot screenshot-1.png, written down by gemini]\nFiori app Manage Quotes\nError Q7 | Price missing')
    expect(await fails(POST(`${T}/InputDocuments`, { request_ID: own.ID, fileName: 'fake.png', content: b64('not a picture'), sequenceNo: 5 }))).toMatch(/^400 fake.png is not a PNG/)
    await DELETE(`${T}/GenerationRequests(${own.ID})`)
  })

  it('belongs to a QuickDev project: shown on its dashboard, deleted with it', async () => {
    const project = (await POST('/odata/v4/tour/Projects', { name: 'Vehicle pool' })).data
    const home = async () => JSON.parse((await GET('/odata/v4/quickdev/home()')).data.value).projects.find((p) => p.ID === project.ID)
    expect(await home()).toMatchObject({ stage: 'spec', spec: { documents: 0, last: null } })

    const nowhere = cds.utils.uuid()
    expect(await fails(POST(`${T}/GenerationRequests`, { title: 'x', wordTemplate_ID: template.ID, project_ID: nowhere }))).toMatch(/^40/)
    expect(await fails(POST(`${T}/assignProject`, { requestId: request.ID, projectID: nowhere }))).toMatch(/^40/)
    expect(await fails(POST(`${T}/assignProject`, { requestId: nowhere, projectID: project.ID }))).toMatch(/^404/)

    // made in the separate app, added to the project, and taken out again
    await POST(`${T}/assignProject`, { requestId: request.ID, projectID: project.ID })
    expect(await home()).toMatchObject({ stage: 'files', spec: { documents: 1, versions: 2, last: { title: 'Web orders', version: 2 } } })
    await POST(`${T}/assignProject`, { requestId: request.ID, projectID: null })
    expect((await home()).spec.documents).toBe(0)

    const own = (await POST(`${T}/GenerationRequests`, { title: 'Pool', wordTemplate_ID: template.ID, project_ID: project.ID })).data
    await POST(`${T}/InputDocuments`, { request_ID: own.ID, fileName: 'pool.txt', content: b64('Cars.'), sequenceNo: 1 })
    await DELETE(`/odata/v4/tour/Projects(${project.ID})`)
    const { GenerationRequests, InputDocuments } = cds.entities('techgen')
    expect((await cds.ql.SELECT.from(GenerationRequests)).map((r) => r.ID)).toEqual([request.ID])
    expect((await cds.ql.SELECT.from(InputDocuments)).map((d) => d.request_ID)).toEqual([request.ID])
  })

  it('downloads Word and HTML, finalizes and deletes', async () => {
    const v2 = (await versions())[1]
    const get = async (format) => (await GET(`${T}/downloadTechSpec(generatedSpecId=${v2.ID},format='${format}')`)).data
    const file = await get('DOCX')
    expect(file.fileName).toBe('Web_orders.docx')
    const xml = strFromU8(unzipSync(new Uint8Array(Buffer.from(file.contentBase64, 'base64')))['word/document.xml'])
    expect(xml).toContain('Creates a sales order for every web order.')
    expect(xml).toContain('E-001')
    expect(Buffer.from((await get('HTML')).contentBase64, 'base64').toString()).toContain('<h2 id="sec1">Purpose</h2>')
    expect(await fails(get('PDF'))).toMatch(/^400/)

    await POST(`${T}/finalizeTechSpec`, { generatedSpecId: v2.ID })
    expect((await versions())[1].status).toBe('Final')
    expect(await fails(POST(`${T}/GeneratedSpecs`, { request_ID: request.ID, html: '<p>x</p>' }))).toMatch(/^405/)

    await DELETE(`${T}/GenerationRequests(${request.ID})`)
    await DELETE(`${A}/Guidelines(${guideline.ID})`)
    const { GeneratedSpecs, InputDocuments, GuidelineChunks } = cds.entities('techgen')
    for (const e of [GeneratedSpecs, InputDocuments, GuidelineChunks]) expect(await cds.ql.SELECT.from(e)).toHaveLength(0)
  })
})
