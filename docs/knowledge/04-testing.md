# Testing

## Testing overview
Page: testing.dashboard
The testing overview shows requirement coverage, test cases by status and result, the last runs, the share of automated cases, and the gaps: requirements without a test, failing requirements, test cases without a requirement.

## Requirements
Page: testing.requirements
Requirements are what the app must do (user stories, functional requirements). Link test cases to them to see what is covered and what is verified. Import them from a spreadsheet or write them one by one.

## Test cases
Page: testing.cases
A test case has steps with the expected result, a priority, a status and an automation state (manual, candidate, automated). Write them, import a test book (Excel, CSV, TSV or JSON; usual column names are recognised), or draft them from a recording or with AI.

## Coverage matrix
Page: testing.coverage
The matrix shows requirements against test cases: which requirement is covered by which case and what the last result was.

## Test runs
Page: testing.runs
A run executes a set of test cases for a build and an environment. Each case is marked passed, failed, blocked or skipped, with notes and evidence; failures can be linked to defects. Ask the agent "create a test run" to make one with all active cases.

## Automation
Page: testing.automation
Automation shows which test cases are automated and which are candidates, and links them to wdi5 scripts.

## wdi5 scripts
Page: testing.scripts
wdi5 scripts are automated UI tests generated from a recording: a plan of steps and locators that can be edited, checked with a dry run, and applied to the app's files as a ready-to-run wdi5 project.

## Testing setup
Page: testing.setup
Setup holds the settings of testing: the AI for drafting test cases (the server's provider), import options and the test environment.
