using { review } from '../db/review';
using { tourd } from '../db/schema';

// QuickReview and the Git repository of a project: the project's files come from the repository (syncFiles), and
// reviews of pull requests, commits and commit ranges are checked against the project's own guidelines (each project,
// often each client, has its own). Like the other QuickDev services, functions return JSON in a LargeString.
// Writes go through the actions only; the Git token is never returned.
@path: '/odata/v4/review'
service ReviewService {

  @readonly entity Projects as projection on tourd.Projects { ID, name, description, appId, createdAt, modifiedAt };

  type ProviderInfo { id : String; label : String; configured : Boolean; model : String; redaction : Boolean; }

  function reviewMeta() returns LargeString;                     // severities, categories, kinds, packs: the UI draws from it
  function providers() returns many ProviderInfo;
  function overview() returns LargeString;                       // every project with its repository and latest review
  function projectInfo(projectID : UUID) returns LargeString;    // connection (no token), settings, numbers
  function branches(projectID : UUID) returns LargeString;
  function pulls(projectID : UUID, state : String) returns LargeString;
  function commits(projectID : UUID, branch : String) returns LargeString;
  function listReviews(projectID : UUID) returns LargeString;
  function getReview(ID : UUID) returns LargeString;              // review, findings, reviewed files with patches
  function reviewStatus(ID : UUID) returns LargeString;           // progress of a running review (polled)
  function listRules(projectID : UUID) returns LargeString;       // the rules of the project
  function listGuidelines(projectID : UUID) returns LargeString;

  // the repository: public (access 'public', no token) or private (access 'token'); branch and folder: where the files come from
  action checkRepository(url : String, provider : String, access : String, token : String) returns LargeString; // test, nothing stored
  action saveConnection(projectID : UUID, url : String, provider : String, token : String, access : String, branch : String, folder : String) returns LargeString;
  // pull the files of the branch in the background (state: projectInfo connection.sync, or gitJob). Changes made in QuickDev are
  // kept (keep false: dropped); conflicts, when both sides changed a file: stop (default) | mine | git
  action syncFiles(projectID : UUID, keep : Boolean, conflicts : String) returns LargeString;
  // and back: the changes made in QuickDev as one commit on the project's branch or a new one (then the project works on it),
  // in the background (gitJob). paths: only these files. pullRequest: also open one into target. Needs a token that may write.
  function gitStatus(projectID : UUID) returns LargeString;      // branch, newer commits in Git, the files Git does not have yet
  function gitJob(projectID : UUID) returns LargeString;         // the running or last pull, switch or push
  action pushChanges(projectID : UUID, message : LargeString, paths : many String, newBranch : String, pullRequest : Boolean, target : String) returns LargeString;
  action switchBranch(projectID : UUID, branch : String, conflicts : String) returns LargeString;
  action createBranch(projectID : UUID, name : String) returns LargeString;
  action createPullRequest(projectID : UUID, title : String, description : LargeString, target : String) returns LargeString;
  action testConnection(projectID : UUID) returns LargeString;
  action deleteConnection(projectID : UUID) returns Boolean;
  action saveSettings(projectID : UUID, data : LargeString) returns LargeString;

  // reviews
  action startReview(projectID : UUID, kind : String, number : Integer, sha : String, base : String, head : String, provider : String, model : String) returns LargeString;
  action deleteReview(ID : UUID) returns Boolean;
  action setFinding(ID : UUID, state : String, note : String) returns LargeString;

  // guidelines and rules of a project
  action saveRule(ID : UUID, projectID : UUID, data : LargeString) returns LargeString;
  action deleteRule(ID : UUID) returns Boolean;
  action setRulesEnabled(IDs : LargeString, enabled : Boolean) returns Integer;
  action addPack(projectID : UUID, pack : String) returns LargeString;
  action uploadGuideline(projectID : UUID, name : String, content : LargeString, isText : Boolean, provider : String, model : String) returns LargeString;
  action saveRules(projectID : UUID, guidelineID : UUID, rules : LargeString) returns LargeString;
  action deleteGuideline(ID : UUID) returns Boolean;
  action copyRules(projectID : UUID, fromProjectID : UUID) returns LargeString; // guidelines and rules of another project
}
