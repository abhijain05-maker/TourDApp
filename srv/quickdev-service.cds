using { tourd } from '../db/schema';

// QuickDev: the one product around the areas of a project (Design, Testing, Review, Go-live). This service only reads
// what the area services already know and puts it together for the home page and the project dashboard; the
// QuickDev Agent (actions below) acts through the same services. Functions return JSON in a LargeString.
@path: '/odata/v4/quickdev'
service QuickDevService {

  @readonly entity Projects as projection on tourd.Projects { ID, name, description, appId, createdAt, modifiedAt };

  /** All projects with the state of every area, and the AI provider the server uses (.env). */
  function home() returns LargeString;
  /** One project: every area's numbers, recent activity. */
  function dashboard(projectID : UUID) returns LargeString;
  /** Leaves a step of the dashboard out for this project (skip = true) or takes it back in. Returns the skipped steps. */
  action skipStep(projectID : UUID, step : String, skip : Boolean) returns LargeString;
  /** The AI provider of .env (TOURD_LLM_PROVIDER), as the header shows it. */
  function ai() returns LargeString;

  /**
   * QuickDev Agent: one turn. input = { text, history, context, expect }. With AI the turn runs in the background and
   * the answer is { job } (poll agentStatus); without AI it is the turn itself:
   * { reply, options, pending, ui, steps, history, expect }.
   */
  action agent(input : LargeString) returns LargeString;
  /** QuickDev Agent: how a turn in the background is going: { status, steps, thinking, result }. */
  function agentStatus(job : String) returns LargeString;
  /** QuickDev Agent: stops a turn in the background. */
  action agentStop(job : String) returns Boolean;
  /** QuickDev Agent: run a change the user confirmed. input = { call, history, context }. */
  action agentConfirm(input : LargeString) returns LargeString;
}
