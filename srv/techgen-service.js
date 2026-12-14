// TechGen: writes a technical specification from functional specification files, the development guidelines and the
// customer's Word template, with Google Gemini or SAP Generative AI Hub (lib/techgen). A generation runs in the background
// and never holds a database transaction while the AI works; the app polls the request.
import cds from '@sap/cds'
import { registerAuthz } from './lib/service/authz.js'
import { scrub } from './lib/llm/secrets.js'
import { toBuffer, readText, FileError } from './lib/techgen/files.js'
import { splitIntoChunks, closestChunks } from './lib/techgen/rag.js'
import { analyseTemplate, fillTemplate, TemplateError } from './lib/techgen/word.js'
import { availableAis, chooseAi, inputText, writeSpec, changeSpec, AiError } from './lib/techgen/generate.js'
import { INTEGRATION_NOTE } from './lib/techgen/integration.js'
import { imageText, isImage } from './lib/techgen/image.js'
import { htmlPage } from './lib/techgen/html.js'

const { SELECT, INSERT, UPDATE, DELETE } = cds.ql
const LOG = cds.log('techgen')
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

const entities = () => cds.entities('techgen')
const parse = (text, fallback) => {
  try {
    return text ? JSON.parse(text) : fallback
  } catch {
    return fallback
  }
}
const fileName = (title, ext) =>
  `${
    String(title || 'Technical Specification')
      // eslint-disable-next-line no-control-regex
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^[_.]+|[_.]+$/g, '')
      .slice(0, 120) || 'TechSpec'
  }.${ext}`

/** Problems the user can solve become a clear 400; everything else stays an error of the server. */
const guarded = (fn) => async (req) => {
  try {
    return await fn(req)
  } catch (e) {
    if (e instanceof FileError || e instanceof TemplateError || e instanceof AiError) return req.reject(400, e.message)
    throw e
  }
}

export class TechGenAdminService extends cds.ApplicationService {
  init() {
    registerAuthz(this)
    const { Guidelines, GuidelineChunks, WordTemplates } = entities()

    this.before(
      'CREATE',
      'Guidelines',
      guarded(async (req) => {
        const d = req.data
        if (!d.name?.trim()) return req.reject(400, 'Enter a name for the guideline')
        d.content = await toBuffer(d.content)
        d.fileSize = d.content.length
        d.extractedText = await readText(d.content, d.fileName)
        req._chunks = splitIntoChunks(d.extractedText)
        d.chunkCount = req._chunks.length
      }),
    )
    this.after('CREATE', 'Guidelines', async (_, req) => {
      await INSERT.into(GuidelineChunks).entries(req._chunks.map((chunkText, i) => ({ guideline_ID: req.data.ID, chunkNo: i + 1, chunkText })))
    })
    // the chunks are not part of the service entity, so they are removed here
    this.before('DELETE', 'Guidelines', async (req) => {
      const key = req.params.at(-1)
      await DELETE.from(GuidelineChunks).where({ guideline_ID: key?.ID ?? key })
    })

    this.before(
      'CREATE',
      'WordTemplates',
      guarded(async (req) => {
        const d = req.data
        if (!d.name?.trim()) return req.reject(400, 'Enter a name for the Word template')
        d.content = await toBuffer(d.content)
        d.fileSize = d.content.length
        d.profile = JSON.stringify(analyseTemplate(d.content))
      }),
    )

    const setActive = (entity) => async (req) => {
      if (!(await UPDATE(entity).set({ isActive: !!req.data.active }).where({ ID: req.data.ID ?? null }))) return req.reject(404, 'Not found')
      return true
    }
    this.on('setGuidelineActive', setActive(Guidelines))
    this.on('setWordTemplateActive', setActive(WordTemplates))

    this.on('downloadWordTemplate', async (req) => {
      const t = await SELECT.one.from(WordTemplates).columns('fileName', 'content').where({ ID: req.data.ID ?? null })
      if (!t) return req.reject(404, 'This Word template does not exist any more')
      return { fileName: t.fileName || 'template.docx', mimeType: DOCX, contentBase64: (await toBuffer(t.content)).toString('base64') }
    })
    return super.init()
  }
}

export class TechGenService extends cds.ApplicationService {
  init() {
    registerAuthz(this)
    const { Guidelines, GuidelineChunks, WordTemplates, GenerationRequests, RequestGuidelines, InputDocuments, GeneratedSpecs, GenerationLogs } = entities()

    // a generation that was running when the server stopped will not finish
    cds.once('served', () =>
      cds
        .tx({ user: cds.User.privileged }, () => UPDATE(GenerationRequests).set({ status: 'Failed', errorMessage: 'The server stopped during the generation. Start it again.' }).where({ status: 'InProgress' }))
        .catch((e) => LOG.warn('could not close interrupted generations', e.message)),
    )

    // the state of a request and its versions are the server's business; files come one by one (they are read then)
    const checkProject = async (req, ID) => {
      if (ID && !(await SELECT.one.from('tourd.Projects').columns('ID').where({ ID }))) return req.reject(404, 'This project does not exist any more')
    }
    this.before('CREATE', 'GenerationRequests', async (req) => {
      await checkProject(req, req.data.project_ID)
      req.data.status = 'Draft'
      req.data.errorMessage = null
      req.data.step = null
      for (const k of ['generatedSpecs', 'inputDocuments', 'requestGuidelines', 'logs']) delete req.data[k]
    })

    this.before(
      'CREATE',
      'InputDocuments',
      guarded(async (req) => {
        const d = req.data
        d.content = await toBuffer(d.content)
        d.fileSize = d.content.length
        if (isImage(d.fileName)) {
          // a screenshot: the AI of the request writes down what it shows, once
          const request = await SELECT.one.from(GenerationRequests).columns('aiProvider').where({ ID: d.request_ID ?? null })
          const ai = chooseAi(availableAis().some((a) => a.id === request?.aiProvider) ? request.aiProvider : null)
          d.extractedText = await imageText(d.content, d.fileName, ai)
        } else d.extractedText = await readText(d.content, d.fileName)
      }),
    )

    this.on('aiProviders', () => availableAis())

    // ------------------------------------------------------------------ generation

    const start = async (req, options = {}) => {
      const { requestId } = req.data
      const request = await SELECT.one.from(GenerationRequests).columns('ID', 'status', 'aiProvider').where({ ID: requestId ?? null })
      if (!request) return req.reject(404, 'This request does not exist any more')
      if (request.status === 'InProgress') return req.reject(409, 'A generation is already running for this request')
      const ai = chooseAi(req.data.provider || (availableAis().some((a) => a.id === request.aiProvider) ? request.aiProvider : null))
      await UPDATE(GenerationRequests).set({ status: 'InProgress', step: 'reading', errorMessage: null, aiProvider: ai.id }).where({ ID: requestId })
      const user = req.user
      req.on('succeeded', () => setImmediate(() => run(requestId, ai, user, options)))
      return requestId
    }
    this.on('generateTechSpec', guarded((req) => start(req)))
    this.on(
      'regenerateTechSpec',
      guarded(async (req) => {
        const newDocuments = [...new Set((req.data.newDocuments ?? []).filter(Boolean))]
        if (newDocuments.length) {
          const found = await SELECT.from(InputDocuments).columns('ID').where({ ID: { in: newDocuments }, request_ID: req.data.requestId ?? null })
          if (found.length !== newDocuments.length) return req.reject(400, 'An attached file does not belong to this specification')
        }
        return start(req, { instruction: req.data.refinementInstruction?.trim(), baseId: req.data.generatedSpecId, again: true, newDocuments })
      }),
    )

    /** Reads, asks the AI, saves: each database step in its own short transaction. */
    const run = async (requestId, ai, user, options) => {
      const inTx = (fn) => cds.tx({ user }, fn)
      const log = (stepName, status, message, more = {}) => inTx(() => INSERT.into(GenerationLogs).entries({ request_ID: requestId, stepName, status, message, modelName: ai.model, ...more }))
      const started = Date.now()
      try {
        const { material, notes } = await inTx(() => collect(requestId, options))
        await log('Retrieve', 'Success', `${material.chunks.length} guideline part(s) chosen`)
        const step = (name) => inTx(() => UPDATE(GenerationRequests).set({ step: name }).where({ ID: requestId }))
        await step('writing')
        // a long specification takes many calls (lib/techgen/long.js): the page shows how far it is
        const spec = await (material.instruction ? changeSpec({ material, ai, signal: AbortSignal.timeout(9 * 60_000) }) : writeSpec({ material, ai, signal: AbortSignal.timeout(28 * 60_000), progress: (stage, done, all) => step(all ? `${stage} ${done}/${all}` : stage) }))
        await step('checking')
        if (options.newDocuments?.length) spec.changes = [spec.changes, `Written with the attached files: ${material.attachedNames.join(', ')}`].filter(Boolean).join('\n')
        if (spec.unplaced?.length)
          notes.push(`Names and codes from the files that are not in the document; check whether they are needed: ${spec.unplaced.slice(0, 25).join(', ')}${spec.unplaced.length > 25 ? ` and ${spec.unplaced.length - 25} more` : ''}`)
        if (spec.open?.length) notes.push(`The AI wrote nothing for these sections of the Word template: ${spec.open.join(', ')}`)
        await inTx(async () => {
          // deleted while the AI was working
          if (!(await UPDATE(GenerationRequests).set({ status: 'Completed', errorMessage: null }).where({ ID: requestId }))) return
          const last = await SELECT.one.from(GeneratedSpecs).columns('version').where({ request_ID: requestId }).orderBy('version desc')
          await UPDATE(GeneratedSpecs).set({ isLatest: false }).where({ request_ID: requestId, isLatest: true })
          await INSERT.into(GeneratedSpecs).entries({
            request_ID: requestId,
            version: (last?.version ?? 0) + 1,
            status: 'Draft',
            isLatest: true,
            html: spec.html,
            fill: JSON.stringify({ tables: spec.tables, placeholders: spec.placeholders }),
            provider: ai.id,
            modelName: ai.model,
            notes: notes.join('\n') || null,
            changes: spec.changes ?? null,
          })
          const { inputTokens, outputTokens } = spec.usage
          await INSERT.into(GenerationLogs).entries({ request_ID: requestId, stepName: 'Generate', status: 'Success', message: `${spec.changes ?? 'The whole document'} (${inputTokens} tokens read, ${outputTokens} written)`, modelName: ai.model, durationMs: Date.now() - started, tokenUsage: inputTokens + outputTokens })
        })
      } catch (e) {
        const message = e?.name === 'TimeoutError' || e?.name === 'AbortError' ? `${ai.label} did not answer in time. Try again.` : scrub(e?.message ?? String(e))
        LOG.warn('generation failed:', message)
        // files attached to a change that did not happen would otherwise be used by every later run
        if (options.newDocuments?.length) await inTx(() => DELETE.from(InputDocuments).where({ ID: { in: options.newDocuments }, request_ID: requestId })).catch((x) => LOG.warn('could not remove attached files:', x.message))
        await inTx(async () => {
          if (await UPDATE(GenerationRequests).set({ status: 'Failed', errorMessage: message }).where({ ID: requestId }))
            await INSERT.into(GenerationLogs).entries({ request_ID: requestId, stepName: 'Generate', status: 'Failed', message, modelName: ai.model, durationMs: Date.now() - started })
        }).catch((x) => LOG.error('could not store the failure:', x.message))
      }
    }

    const collect = async (requestId, { instruction, baseId, again, newDocuments = [] }) => {
      const request = await SELECT.one.from(GenerationRequests).where({ ID: requestId })
      if (!request) throw new AiError('This request does not exist any more')
      const template = request.wordTemplate_ID && (await SELECT.one.from(WordTemplates).columns('name', 'isActive', 'profile', 'content').where({ ID: request.wordTemplate_ID }))
      if (!template) throw new AiError('Choose a Word template (the chosen one does not exist any more)')
      const links = await SELECT.from(RequestGuidelines).columns('guideline_ID').where({ request_ID: requestId }).orderBy('sequenceNo')
      const guidelines = links.length ? await SELECT.from(Guidelines).columns('ID', 'name', 'isActive').where({ ID: { in: links.map((l) => l.guideline_ID) } }) : []
      if (!guidelines.length) throw new AiError('Choose at least one guideline (the chosen ones do not exist any more)')
      if (!again) {
        const off = [template, ...guidelines].filter((x) => !x.isActive).map((x) => x.name)
        if (off.length) throw new AiError(`Not active any more: ${off.join(', ')}`)
      }
      const documents = await SELECT.from(InputDocuments).columns('ID', 'fileName', 'extractedText').where({ request_ID: requestId }).orderBy('sequenceNo')
      if (!documents.length) throw new AiError('Upload at least one functional specification file')

      const { text: input, cut, integration } = inputText(documents)
      // found out from the files unless the user chose; kept, so that the page shows it and Regenerate writes the same kind
      const kind = request.specType || (integration ? 'integration' : 'general')
      if (kind !== request.specType) await UPDATE(GenerationRequests).set({ specType: kind }).where({ ID: requestId })
      if (kind === 'integration') request.kindNote = INTEGRATION_NOTE
      const chunks = await SELECT.from(GuidelineChunks).columns('guideline_ID', 'chunkNo', 'chunkText').where({ guideline_ID: { in: guidelines.map((g) => g.ID) } })
      const base = again && instruction && (await SELECT.one.from(GeneratedSpecs).columns('html', 'fill').where(baseId ? { ID: baseId, request_ID: requestId } : { request_ID: requestId }).orderBy('version desc'))
      if (instruction && !base) throw new AiError('The version to change does not exist any more')
      // a change needs the rules about that change only
      // a change with attached files: those are its source, the other files the background
      const attachedDocs = documents.filter((d) => newDocuments.includes(d.ID))
      // one call of the AI reads them all, so they share 100,000 characters
      const fromAttached = base && attachedDocs.length ? inputText(attachedDocs, 100_000) : { text: '', cut: [] }
      const attached = fromAttached.text
      const earlier = attached ? inputText(documents.filter((d) => !newDocuments.includes(d.ID))).text : input
      const query = base ? [instruction, attached.slice(0, 4000)].filter(Boolean).join('\n') : [request.title, request.moduleName, request.applicationType, request.specialInstructions, input].filter(Boolean).join('\n')
      const names = new Map(guidelines.map((g) => [g.ID, g.name]))
      const closest = closestChunks(chunks, query, base ? 4 : 12).map((c) => ({ ...c, guidelineName: names.get(c.guideline_ID) }))
      // read again from the file: a template uploaded before TechGen knew more about templates gets the same
      let profile = parse(template.profile, {})
      try {
        profile = analyseTemplate(await toBuffer(template.content))
      } catch {
        // the stored profile is still good
      }
      return {
        material: { request, profile, chunks: closest, input: earlier, attached, attachedNames: attachedDocs.map((d) => d.fileName), ...(base && { currentHtml: base.html, currentFill: parse(base.fill, {}), instruction }) },
        notes: [...cut, ...fromAttached.cut],
      }
    }

    // ------------------------------------------------------------------ versions

    this.on('assignProject', async (req) => {
      const { requestId, projectID } = req.data
      await checkProject(req, projectID)
      if (!(await UPDATE(GenerationRequests).set({ project_ID: projectID || null }).where({ ID: requestId ?? null }))) return req.reject(404, 'This specification does not exist any more')
      return true
    })

    this.on('finalizeTechSpec', async (req) => {
      if (!(await UPDATE(GeneratedSpecs).set({ status: 'Final' }).where({ ID: req.data.generatedSpecId ?? null }))) return req.reject(404, 'This version does not exist any more')
      return true
    })

    this.on(
      'downloadTechSpec',
      guarded(async (req) => {
        const format = String(req.data.format ?? '').toUpperCase()
        if (format !== 'DOCX' && format !== 'HTML') return req.reject(400, 'The format is DOCX or HTML')
        const spec = await SELECT.one.from(GeneratedSpecs).where({ ID: req.data.generatedSpecId ?? null })
        if (!spec) return req.reject(404, 'This version does not exist any more')
        const request = (await SELECT.one.from(GenerationRequests).where({ ID: spec.request_ID })) ?? {}
        const title = request.title || 'Technical Specification'
        if (format === 'HTML') return { fileName: fileName(title, 'html'), mimeType: 'text/html', contentBase64: Buffer.from(htmlPage(spec.html, title)).toString('base64') }

        const template = request.wordTemplate_ID && (await SELECT.one.from(WordTemplates).columns('content').where({ ID: request.wordTemplate_ID }))
        if (!template) return req.reject(400, 'The Word template of this specification was deleted. Download it as HTML, or generate it again with another template.')
        const { tables, placeholders } = parse(spec.fill, {})
        const values = {
          ...placeholders,
          TITLE: title,
          PROJECT_NAME: request.projectName ?? '',
          MODULE_NAME: request.moduleName ?? '',
          APPLICATION_TYPE: request.applicationType ?? '',
          DOCUMENT_REFERENCE: title,
          VERSION: `${spec.version}.0`,
          DOCUMENT_STATUS: spec.status,
          AUTHOR: request.createdBy && request.createdBy !== 'anonymous' ? request.createdBy : '',
          DATE: new Date().toISOString().slice(0, 10),
        }
        const buffer = fillTemplate(await toBuffer(template.content), { html: spec.html, values, tables })
        return { fileName: fileName(title, 'docx'), mimeType: DOCX, contentBase64: buffer.toString('base64') }
      }),
    )
    return super.init()
  }
}
