using { tourd } from '../db/schema';

@path: '/odata/v4/tour'
service TourService {

  // Heavy columns (inventory, file content, raw recording, version definitions) are not part of the
  // list projections; read them with the functions below.
  entity Projects       as projection on tourd.Projects excluding { inventory };
  entity Sources as select from tourd.Sources {
    *,
    case
      when deleted = true then 'deleted'
      when baseHash is null then 'added'
      when hash <> baseHash then 'modified'
      else 'unchanged'
    end as status : String(10)
  } excluding { content, base };
  entity Recordings     as projection on tourd.Recordings excluding { raw };
  entity Tours          as projection on tourd.Tours;
  entity TestPlans      as projection on tourd.TestPlans;
  entity HelpSets       as projection on tourd.HelpSets;
  entity TourVersions   as projection on tourd.TourVersions excluding { definition };
  entity GenerationJobs as projection on tourd.GenerationJobs;
  entity ExtensionTokens as projection on tourd.ExtensionTokens excluding { tokenHash };
  entity ReadinessItems as projection on tourd.ReadinessItems;
  entity ReadinessScans as projection on tourd.ReadinessScans excluding { report };
  entity CutoverPlans   as projection on tourd.CutoverPlans;
  entity CutoverTasks   as projection on tourd.CutoverTasks;
  entity CutoverLog     as projection on tourd.CutoverLog;

  type SourceFile { path : String; content : LargeString; binary : Boolean; }
  type Warning    { code : String; message : String; }
  type SkippedFile { path : String; reason : String; expected : Boolean; }

  type ImportResult {
    imported : Integer;
    ignored  : many String;
    skipped  : many SkippedFile;
    complete : Boolean;
    appId    : String;
    views    : Integer;
    controls : Integer;
    warnings : many Warning;
  }

  type RecordingResult {
    ID         : UUID;
    format     : String;
    steps      : Integer;
    actionable : Integer;
    mapped     : Integer;
    unmapped   : Integer;
    skipped    : Integer;
    purpose    : String;
  }

  type PreviewResult {
    kind       : String;
    definition : LargeString; // the test plan or the tour, as JSON
    actionable : Integer;
    mapped     : Integer;
    unmapped   : Integer;
  }

  type LintIssue  { path : String; code : String; severity : String; message : String; stepId : String; }
  type LintResult { errors : Integer; warnings : Integer; infos : Integer; issues : many LintIssue; }
  type ProviderInfo { id : String; label : String; configured : Boolean; model : String; redaction : Boolean; }

  // sources
  action importSources(projectID : UUID, files : many SourceFile, replace : Boolean) returns ImportResult;
  action parseProject(projectID : UUID) returns ImportResult;
  function getInventory(projectID : UUID) returns LargeString;
  function getSourceContent(sourceID : UUID) returns LargeString;

  // the project's files: read, edit, add, rename, remove, put back
  type FileInfo   { ID : UUID; path : String; kind : String; status : String; size : Integer; binary : Boolean; edited : Boolean; hash : String; }
  type FileDetail { ID : UUID; path : String; kind : String; status : String; binary : Boolean; hash : String; content : LargeString; base : LargeString; }
  function getFile(fileID : UUID) returns FileDetail;
  action   saveFile(fileID : UUID, content : LargeString, expectedHash : String) returns FileInfo;
  action   createFile(projectID : UUID, path : String, content : LargeString, binary : Boolean) returns FileInfo;
  action   renameFile(fileID : UUID, path : String) returns FileInfo;
  action   deleteFile(fileID : UUID) returns FileInfo;
  action   revertFile(fileID : UUID) returns FileInfo;
  action   acceptChanges(projectID : UUID, fileIDs : many UUID) returns Integer;
  function getChanges(projectID : UUID) returns many FileInfo;

  // adding a tour to the project's files (the player, the manifest entry, the button, the handler)
  type ApplyNote { code : String; message : String; }
  type ApplyEdit { path : String; action : String; what : String; before : LargeString; after : LargeString; }
  type ApplyPlan { ok : Boolean; blocking : many ApplyNote; notes : many ApplyNote; edits : many ApplyEdit; existing : LargeString; }
  type ApplyResult { applied : Integer; paths : many String; }
  // wdi5 tests: a plan made from a recording, edited as a table, written into the project's files
  action createTestPlan(projectID : UUID, recordingID : UUID, name : String, settings : LargeString) returns TestPlans;
  action saveTestPlan(planID : UUID, definition : LargeString, baseVersion : Integer) returns TestPlans;
  action rebuildTestPlan(planID : UUID) returns TestPlans;
  function capability(scope : String, id : UUID) returns LargeString;
  function dryRunTestPlan(planID : UUID) returns LargeString;
  action previewTestApply(planID : UUID) returns ApplyPlan;
  action applyTestToProject(planID : UUID, paths : many String, accept : Boolean) returns ApplyResult;

  action previewTourApply(tourID : UUID) returns ApplyPlan;
  action applyTourToProject(tourID : UUID, paths : many String, accept : Boolean) returns ApplyResult;

  // recordings
  action importRecording(projectID : UUID, name : String, raw : LargeString, format : String, purpose : String) returns RecordingResult;
  // what TourD would make of a recording that is not sent yet (nothing is saved); kind: test | tour
  action previewRecording(projectID : UUID, raw : LargeString, kind : String) returns PreviewResult;
  action setRecordingPurpose(recordingID : UUID, purpose : String) returns Recordings;
  function getRecording(recordingID : UUID) returns LargeString; // mapped against the current inventory

  // tours
  action generateTour(projectID : UUID, recordingID : UUID, provider : String, model : String, title : String) returns GenerationJobs;
  action createTour(projectID : UUID, name : String, definition : LargeString) returns Tours;
  action saveTour(tourID : UUID, definition : LargeString, note : String, autosave : Boolean, baseVersion : Integer) returns Tours;
  action restoreVersion(tourID : UUID, version : Integer) returns Tours;
  action refineStep(tourID : UUID, stepID : String, instruction : String, provider : String, model : String) returns Tours;
  function getTourVersion(tourID : UUID, version : Integer) returns LargeString;
  function lintTour(tourID : UUID) returns LintResult;

  // help: topics bound to controls, authored in the browser extension (or the designer)
  action createHelpSet(projectID : UUID, name : String) returns HelpSets;
  action saveHelpSet(helpID : UUID, definition : LargeString, baseVersion : Integer) returns HelpSets;
  action saveHelpTopic(projectID : UUID, helpID : UUID, topic : LargeString) returns HelpSets;
  action deleteHelpTopic(helpID : UUID, topicID : String) returns HelpSets;
  // adding the help to the project's files (the layer, help.json, the manifest entry, the start in the Component)
  action previewHelpApply(helpID : UUID) returns ApplyPlan;
  action applyHelpToProject(helpID : UUID, paths : many String, accept : Boolean) returns ApplyResult;
  // AI: writes the topic from the control (when there is no text yet) or improves what is written; JSON {title, summary, text, note, generator}
  action improveHelpTopic(projectID : UUID, topic : LargeString, control : LargeString, screen : String, instruction : String, provider : String, model : String) returns LargeString;

  // readiness: what the project depends on (destinations, services, roles ...), listed by a scan, checked by people.
  // The functions return JSON (like the ones above) so a new kind of check needs no change here.
  function readinessMeta() returns LargeString;                              // categories, answers, levels
  function readinessSummary(projectID : UUID) returns LargeString;           // numbers per category, last scan, outdated?
  function readinessScanReport(projectID : UUID) returns LargeString;        // what the last scan added / removed / could not read
  action   scanReadiness(projectID : UUID) returns LargeString;
  action   checkReadiness(itemID : UUID, status : String, note : String, owner : String, inputs : LargeString) returns ReadinessItems;
  action   addReadinessItem(projectID : UUID, category : String, title : String, summary : String) returns ReadinessItems;
  action   removeReadinessItem(itemID : UUID) returns Boolean;
  // AI: what usually goes wrong with one check and how to find out; JSON {summary, causes, nextSteps, needsInfo, symptom, generator, model, at}. A suggestion, kept on the check.
  action   explainReadinessItem(itemID : UUID, symptom : String, provider : String, model : String) returns LargeString;

  // cutover: the runbook of a move (rehearsals, test landscapes, production). Several plans per project; the tasks can be
  // drafted from the readiness checklist. Functions return JSON, so a new phase or status needs no change here.
  function cutoverMeta() returns LargeString;                                // phases, statuses, plan types
  function cutoverOverview(projectID : UUID) returns LargeString;            // every plan of the project with its numbers
  function cutoverPlan(planID : UUID) returns LargeString;                   // one plan: numbers, schedule, readiness gate
  action   createCutoverPlan(projectID : UUID, name : String, type : String, landscape : String, plannedStart : Timestamp, copyFrom : UUID, useActuals : Boolean, fromReadiness : Boolean) returns CutoverPlans;
  action   updateCutoverPlan(planID : UUID, name : String, type : String, landscape : String, plannedStart : Timestamp, note : String, clearStart : Boolean) returns CutoverPlans;
  action   setCutoverPlanStatus(planID : UUID, status : String) returns CutoverPlans;
  action   decideCutover(planID : UUID, decision : String, note : String) returns CutoverPlans;
  action   deleteCutoverPlan(planID : UUID) returns Boolean;
  action   draftCutoverTasks(planID : UUID) returns LargeString;
  action   addCutoverTask(planID : UUID, phase : String, title : String) returns CutoverTasks;
  action   updateCutoverTask(taskID : UUID, phase : String, title : String, detail : String, rollback : String, owner : String, plannedMinutes : Integer, dependsOn : String, status : String, note : String) returns CutoverTasks;
  action   moveCutoverTask(taskID : UUID, delta : Integer) returns Boolean;
  action   deleteCutoverTask(taskID : UUID) returns Boolean;
  // retrospective of a run: the numbers (always) and, when a provider is given, an AI's reading; JSON, kept on the plan
  action   runCutoverRetrospective(planID : UUID, provider : String, model : String) returns LargeString;
  // import a runbook from a spreadsheet: "preview" reads the file and writes nothing; "import" makes the plan from the tasks
  action   previewCutoverImport(projectID : UUID, format : String, content : LargeString, sheet : String, mapping : String, provider : String, model : String) returns LargeString;
  action   importCutoverRunbook(projectID : UUID, name : String, type : String, landscape : String, plannedStart : Timestamp, tasks : LargeString) returns CutoverPlans;

  function providers() returns many ProviderInfo;

  // browser extension pairing: the token is shown once, only its hash is kept
  type NewToken { ID : UUID; name : String; token : String; }
  action createExtensionToken(name : String) returns NewToken;
  action revokeExtensionToken(ID : UUID) returns Boolean;
}

// Derived or system-managed data cannot be written directly (handlers in tour-service.js enforce the rest).
annotate TourService.Projects with {
  appId       @readonly;
  parseStatus @readonly;
};
annotate TourService.GenerationJobs with @readonly;
annotate TourService.TourVersions with @readonly;
annotate TourService.HelpSets with @readonly; // written by the actions above only
annotate TourService.ExtensionTokens with @readonly;
annotate TourService.ReadinessItems with @readonly @cds.query.limit: { default: 2000, max: 5000 }; // written by the actions above only
annotate TourService.ReadinessScans with @readonly;
annotate TourService.CutoverPlans with @readonly; // written by the actions above only
annotate TourService.CutoverTasks with @readonly @cds.query.limit: { default: 2000, max: 5000 };
annotate TourService.CutoverLog with @readonly @cds.query.limit: { default: 500, max: 2000 };
