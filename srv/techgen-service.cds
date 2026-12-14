using { techgen } from '../db/techgen';

type TechGenFile {
  fileName      : String;
  mimeType      : String;
  contentBase64 : LargeString;
}

type TechGenAi {
  id        : String;
  label     : String;
  model     : String;
  isDefault : Boolean;
}

// Guidelines and Word templates (the Settings page). Uploads are JSON with the file in base64.
@path: '/odata/v4/techgen-admin'
@cds.server.body_parser.limit: '50mb'
service TechGenAdminService {
  @Capabilities.Updatable: false
  entity Guidelines    as projection on techgen.Guidelines excluding { chunks };

  @Capabilities.Updatable: false
  entity WordTemplates as projection on techgen.WordTemplates;

  action   setGuidelineActive(ID : UUID, active : Boolean) returns Boolean;
  action   setWordTemplateActive(ID : UUID, active : Boolean) returns Boolean;
  function downloadWordTemplate(ID : UUID) returns TechGenFile;
}

// Generating technical specifications. A generation runs in the background; the app polls the request.
@path: '/odata/v4/techgen'
@cds.server.body_parser.limit: '50mb'
service TechGenService {
  @readonly entity Guidelines    as projection on techgen.Guidelines excluding { content, extractedText, chunks };
  @readonly entity WordTemplates as projection on techgen.WordTemplates excluding { content };

  @Capabilities.Updatable: false
  entity GenerationRequests      as projection on techgen.GenerationRequests;

  @Capabilities.Updatable: false
  entity RequestGuidelines       as projection on techgen.RequestGuidelines;

  @Capabilities.Updatable: false
  entity InputDocuments          as projection on techgen.InputDocuments;

  // written by the generation only; a version can be deleted
  @Capabilities: { Insertable: false, Updatable: false }
  entity GeneratedSpecs          as projection on techgen.GeneratedSpecs;

  @readonly entity GenerationLogs as projection on techgen.GenerationLogs;

  /** The AI services that are set up on the server. */
  function aiProviders() returns many TechGenAi;

  /**
   * provider: gemini or sap-ai-core; empty takes the one of the request, then the server's default.
   * regenerateTechSpec changes only what refinementInstruction asks for; without one the document is written anew.
   * newDocuments: files uploaded (InputDocuments of the request) for this change; they are its source and stay with the
   * request; when the run fails they are removed again.
   */
  action   generateTechSpec(requestId : UUID, provider : String) returns UUID;
  action   regenerateTechSpec(requestId : UUID, generatedSpecId : UUID, refinementInstruction : LargeString, provider : String, newDocuments : many UUID) returns UUID;
  /** Puts a specification into a QuickDev project; without projectID it belongs to none again. */
  action   assignProject(requestId : UUID, projectID : UUID) returns Boolean;
  action   finalizeTechSpec(generatedSpecId : UUID) returns Boolean;

  /** format: DOCX or HTML */
  function downloadTechSpec(generatedSpecId : UUID, format : String) returns TechGenFile;
}
