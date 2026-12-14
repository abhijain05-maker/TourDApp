namespace techgen;

using { cuid, managed } from '@sap/cds/common';

// TechGen (app/techgen): from a functional specification to a technical specification, grounded in the development
// guidelines and written into the customer's Word template.

/** Development guidelines. The text is cut into chunks; the closest ones go to the AI with the functional spec. */
entity Guidelines : cuid, managed {
  name          : String(150);
  description   : String(1000);
  category      : String(100); // CAPM, ABAP, Integration, Security
  projectType   : String(100); // S4, BTP, UI5
  moduleName    : String(100); // MM, SD, FI, Cross
  version       : String(30);
  tags          : String(1000);
  isActive      : Boolean default true;
  fileName      : String(255);
  mimeType      : String(100);
  fileSize      : Integer;
  content       : LargeBinary;
  extractedText : LargeString;
  chunkCount    : Integer;
  chunks        : Composition of many GuidelineChunks on chunks.guideline = $self;
}

entity GuidelineChunks : cuid {
  guideline : Association to Guidelines;
  chunkNo   : Integer;
  chunkText : LargeString;
}

/** The customer's Word template (.docx), and what was found in it (JSON, see lib/techgen/word.js). */
entity WordTemplates : cuid, managed {
  name        : String(150);
  description : String(1000);
  version     : String(30);
  isActive    : Boolean default true;
  fileName    : String(255);
  mimeType    : String(100);
  fileSize    : Integer;
  content     : LargeBinary;
  profile     : LargeString;
}

/** One generation: what was chosen and uploaded, and the versions that came out of it. */
entity GenerationRequests : cuid, managed {
  project_ID          : UUID;                        // the QuickDev project it belongs to; empty: made in the separate app
  title               : String(200);
  projectName         : String(150);
  moduleName          : String(100);
  applicationType     : String(100);
  specialInstructions : LargeString;
  wordTemplate        : Association to WordTemplates;
  aiProvider          : String(40);                  // gemini | sap-ai-core; empty = the server's default
  specType            : String(20);                  // integration | general; empty = found out from the files (an iFlow: integration)
  status              : String(30) default 'Draft';  // Draft, InProgress, Completed, Failed
  step                : String(20); // while it runs: reading, writing, checking
  errorMessage        : LargeString;
  requestGuidelines   : Composition of many RequestGuidelines on requestGuidelines.request = $self;
  inputDocuments      : Composition of many InputDocuments on inputDocuments.request = $self;
  generatedSpecs      : Composition of many GeneratedSpecs on generatedSpecs.request = $self;
  logs                : Composition of many GenerationLogs on logs.request = $self;
}

entity RequestGuidelines : cuid {
  request    : Association to GenerationRequests;
  guideline  : Association to Guidelines;
  sequenceNo : Integer;
}

/** The uploaded functional specification files. */
entity InputDocuments : cuid, managed {
  request       : Association to GenerationRequests;
  fileName      : String(255);
  mimeType      : String(100);
  fileSize      : Integer;
  content       : LargeBinary;
  extractedText : LargeString;
  sequenceNo    : Integer;
}

/** The versions of a technical specification. */
entity GeneratedSpecs : cuid, managed {
  request   : Association to GenerationRequests;
  version   : Integer default 1;
  status    : String(30) default 'Draft'; // Draft, Final
  isLatest  : Boolean default true;
  html      : LargeString; // cleaned: structure only, no scripts, styles or links to other servers
  fill      : LargeString; // JSON: values for the tables and placeholders of the Word template
  provider  : String(40);
  modelName : String(100);
  changes   : LargeString; // after a change: which sections are different from the version before
  notes     : LargeString; // what the reader should know (for example: the specification was cut)
}

/** What happened during a generation. */
entity GenerationLogs : cuid, managed {
  request    : Association to GenerationRequests;
  stepName   : String(100);
  status     : String(30);
  message    : LargeString;
  modelName  : String(100);
  durationMs : Integer;
  tokenUsage : Integer;
}
