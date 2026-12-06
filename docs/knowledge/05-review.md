# Code review

## Code reviews
Page: review.reviews
A review reads a pull request, a commit or a range of commits of the project's repository and checks the changed lines against the project's guidelines and rules. Rules with a pattern are checked without AI; with AI (Gemini or SAP AI Core) every changed file is reviewed against all rules and gets explanations and suggested fixes. "New review": choose the pull request (or commit, or range) and start. The review runs in the background and shows its progress. Ask the agent "review my latest PR".

## Findings
Page: review.reviews
Each finding names the rule it breaks, the severity (blocker, major, minor, info), the file and line, why it matters and a suggested fix. Accept or dismiss a finding, with a note; a finding dismissed once stays dismissed in later reviews of the project. The review passes or fails its gate (see Review settings). A PDF report can be downloaded for the pull request.

## What a review needs
Page: review.reviews
A connected repository (Settings) and rules (Settings › Guidelines). Without AI only rules with a pattern are checked: add a rule pack. Pull requests that are very large are cut to the first files (Max files in the review settings); files that match the skip patterns (lock files, generated code, docs) are left out.
