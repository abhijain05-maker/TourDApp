namespace review;

using { cuid, managed } from '@sap/cds/common';
using { tourd.Projects } from './schema';

// QuickReview: reviews of the commits and pull requests of a project's Git repository (GitHub or Azure DevOps)
// against the project's coding guidelines (each project, often each client, has its own). Like QuickTest, nothing here is a composition of Projects, so the other
// apps' service does not see these tables; deleting a project removes them (srv/lib/review/service/cleanup.js).

/**
 * The Git repository of a project: where its files come from (Files, Readiness and every generator read them) and what
 * Review reads. A public repository needs no token; a token is stored encrypted and never leaves the server.
 */
entity Connections : cuid, managed {
  project       : Association to Projects not null;
  provider      : String(10) not null;          // github | azure
  url           : String(500) not null;         // the repository address as the user pasted it
  apiBase       : String(500) not null;         // https://api.github.com | https://dev.azure.com/org
  owner         : String(200);                  // GitHub owner, Azure organisation
  space         : String(200);                  // Azure project
  repo          : String(200) not null;
  defaultBranch : String(200);
  tokenEnc      : LargeString;                  // null: public repository, read without a token
  tokenHint     : String(10);                   // last four characters
  access        : String(10) default 'token';   // public | token
  branch        : String(200);                  // the branch the project's files come from (null: the default branch)
  folder        : String(300);                  // the folder of the app in the repository ('' / null: all of it)
  syncStatus    : String(10);                   // running | ok | failed (null: the files never came from Git)
  syncText      : String(1000);
  syncedAt      : Timestamp;
  syncedSha     : String(64);                   // the commit the files are from
  syncFiles     : Integer;
  status        : String(10) default 'unknown'; // ok | failed | unknown
  statusText    : String(500);
  checkedAt     : Timestamp;
  settings      : LargeString;                  // JSON: skip patterns, gate, general findings, limits
}

/** A guideline document. Its text is kept so rules can be proposed again and a finding can quote its source. */
entity Guidelines : cuid, managed {
  project   : Association to Projects;          // the project (client) whose guideline it is (null: from before projects had their own)
  name      : String(300) not null;
  kind      : String(10);                       // pdf | docx | md | txt | paste
  size      : Integer;
  text      : LargeString;
  sections  : Integer default 0;
  warning   : String(500);
}

/** One rule of the guidelines. `check` is a pattern the code finds without AI (optional). */
entity Rules : cuid, managed {
  project     : Association to Projects;        // the project (client) the rule belongs to (null: from before projects had their own)
  code        : String(20) not null;            // SEC-004, unique within the project
  title       : String(300) not null;
  description : LargeString;
  severity    : String(10) default 'major';     // blocker | major | minor | info
  category    : String(30) default 'general';
  appliesTo   : String(500);                    // file patterns, comma separated; empty = every file
  check       : String(1000);                   // a regular expression on added lines
  checkFlags  : String(10);
  examples    : LargeString;                    // JSON {bad, good}
  source      : String(500);                    // document and section
  guideline   : Association to Guidelines;
  enabled     : Boolean default true;
  origin      : String(10) default 'manual';    // manual | pack | ai | import
  pack        : String(30);
}

/** One review of a pull request, a commit or a range of commits. */
entity Reviews : cuid, managed {
  project     : Association to Projects not null;
  seq         : Integer not null;
  code        : String(20) not null;            // RV-001
  kind        : String(10) not null;            // pr | range | commit
  ref         : String(300) not null;           // PR number, sha, base...head
  title       : String(500);
  url         : String(1000);
  branch      : String(300);
  baseRef     : String(300);
  headRef     : String(300);
  author      : String(200);
  authorEmail : String(300);
  commits     : LargeString;                    // JSON [{sha, message, author, date}]
  files       : Integer default 0;
  skipped     : Integer default 0;
  additions   : Integer default 0;
  deletions   : Integer default 0;
  provider    : String(20);
  model       : String(100);
  status      : String(10) default 'running';   // running | done | failed
  progress    : Integer default 0;              // 0..100
  phase       : String(200);
  error       : String(1000);
  summary     : LargeString;                    // JSON {text, strengths, focus}
  counts      : LargeString;                    // JSON {blocker, major, minor, info, total}
  gate        : String(10);                     // pass | fail
  rulesUsed   : Integer default 0;
  usage       : LargeString;                    // JSON {inputTokens, outputTokens, calls}
  diff        : LargeString;                    // JSON of the reviewed files with their patches (what the screen shows)
  startedAt   : Timestamp;
  finishedAt  : Timestamp;
  ranBy       : String(120);
}

/** A point of a review: what is wrong, the rule it breaks, and how to fix it. */
entity Findings : cuid {
  review      : Association to Reviews not null;
  project     : Association to Projects not null;
  seq         : Integer not null;
  ruleCode    : String(20);
  ruleTitle   : String(300);
  category    : String(30);
  severity    : String(10) not null;
  file        : String(500) not null;
  line        : Integer;
  endLine     : Integer;
  title       : String(300) not null;
  explanation : LargeString;
  suggestion  : LargeString;                    // the fixed code (replaces lines line..endLine)
  snippet     : LargeString;                    // the code the finding is about
  origin      : String(10) default 'ai';        // ai | check
  confidence  : String(10);                     // high | medium | low
  fingerprint : String(64);
  state       : String(10) default 'open';      // open | accepted | dismissed
  note        : String(1000);
  decidedBy   : String(120);
  decidedAt   : Timestamp;
}
