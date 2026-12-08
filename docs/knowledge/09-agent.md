# QuickDev Agent

## What the agent does
Page: home
The QuickDev Agent (Ctrl+J, or the Agent button) knows QuickDev and acts in it for you: it reads where projects stand, lists pull requests and starts reviews, creates projects from a Git repository, pulls files, commits and pushes changes, switches and creates branches, opens pull requests, adds rule packs, explains and updates cutover tasks, copies guidelines, scans readiness, creates cutover plans and test runs, generates tours, opens pages, the recorder and the help, and answers questions from this guide. It shows results as tables and cards with buttons for the next step.

## The agent sees the page you are on
Page: home
With each question the agent gets the values you see on the open page (titles, fields, rows, the open dialog), so you can ask "what does this mean?", "which of these are critical?" or "why is the second one blocked?" without typing the data. Passwords and shown tokens are never read, and e-mail addresses and keys are masked. "Sees this page" above the input switches it off and on. A page may show only part of a long list; the agent then reads the rest through its tools.

## Ask AI: add something from the page to the chat
Page: home
Point at anything in QuickDev, for example a cutover task, a readiness check, a review finding, a test case or a card, and press "Ask AI" on its edge: the item goes into the chat with its values, and you ask about it ("Explain this", "How do I do it, step by step?", "What can go wrong?"). Marked text works too. Add up to six items to one question. On a touch screen press "+" next to the input, then the item. For a cutover task the agent can also write the steps, the rollback or the owner into the task, after you confirm. Explaining needs an AI on the server.

## Changes need your confirmation
Page: home
Anything that changes data is shown as a card first (what will happen, for which project); nothing changes until you press its button. Reading and opening pages happen at once. The agent acts with your own rights.

## Tokens never go into the chat
Page: settings
The agent never asks for a token, password or key, and never accepts one. A private repository is connected in Settings: the agent opens the form. A public repository can be connected by the agent directly.

## The agent troubleshoots
Page: home
When something does not work, tell the agent ("the review failed", "the files are not loading", "check Sales orders for problems"). It runs fixed checks of the project (diagnose_project: files, Git connection tested live, file sync, rules, failed or stuck reviews, tour generation, AI, failing tests, readiness), reads the failed requests of the server and the errors of your open page (recent_errors), looks up the known fix in the troubleshooting guide, and can read details of QuickDev's own data (read_data, read only, never secrets) and the server's state (server_health). It explains what is wrong and what to do, and offers the page or the fix, which you confirm.

## Without AI
Page: home
When the server has no AI (or it does not answer), the agent still understands the common requests: status of projects, problem reports ("the review failed": it checks the project), recent errors, server health, review a pull request, create a project, pull files, scan readiness, create a test run or cutover plan, open a page, and questions it can answer from this guide.

<!-- the agent's tools (test/unit/knowledge.test.js checks that every tool is listed here):
list_projects project_status design_status repository_status list_pull_requests list_branches list_commits list_reviews
review_findings project_rules testing_status list_test_cases list_runs readiness_status cutover_status search_docs
create_project connect_public_repository pull_files start_review add_rule_pack copy_rules scan_readiness create_cutover_plan
create_test_run generate_tour git_status push_changes switch_branch create_branch create_pull_request cutover_tasks readiness_items update_cutover_task diagnose_project recent_errors read_data server_health open_page open_review connect_repository open_recorder show_help
-->
