// The help of QuickReview (app/quickreview): the Review area of QuickDev, the project's guidelines and its settings.
// `npm run help:own` turns this into app/quickreview/tourd/help.json. Each topic: [view, control id, title, summary, text, note?].

export default {
  app: 'quickreview',
  helpId: 'quickreview',
  title: 'QuickDev review help',
  viewPrefix: 'quickreview.view.',
  options: { panelTitle: 'QuickDev help', buttonPosition: 'none' },
  topics: [
    // ---- connect the repository (a project without one) ----
    ['Project', 'providerSeg', 'Where the code is', 'GitHub or Azure DevOps.', 'Choose the service that hosts the repository of the app.'],
    ['Project', 'repoUrl', 'Address of the repository', 'Copy it from the browser.', 'For example `https://github.com/my-org/my-repo` or `https://dev.azure.com/my-org/my-project/_git/my-repo`.'],
    ['Project', 'accessSeg', 'Public or private', 'A public repository needs no token.', '**Public**: anyone can read it, no token is needed. **Private**: paste a personal access token. Without a token GitHub allows only about 60 requests an hour, so teams should add one even for a public repository.'],
    ['Project', 'repoToken', 'Access token', 'Read is enough for reviews; write is needed to push.', 'GitHub: a fine-grained token with **Contents: read** and **Pull requests: read**. Azure DevOps: a token with **Code (Read)**. To push from QuickDev give **read and write**. It is tested, stored encrypted and never shown again; it never goes to the AI.'],
    ['Project', 'connectButton', 'Connect and test', 'Check the address and the token.', 'Tests the connection before anything is saved, then lists the pull requests and branches.'],

    // ---- reviews ----
    ['Project', 'newReviewToggle', 'New review', 'Review a pull request or commits.', 'Opens the form to choose what to review. Ask the agent "review my latest PR" to do it in one step.'],
    ['Project', 'kindSeg', 'What to review', 'A pull request, a range or a commit.', '**Pull request**: the changes of a pull request. **Range**: everything between two branches, tags or commits. **Commit**: one commit of a branch.'],
    ['Project', 'pullList', 'Pull requests', 'Choose the one to review.', 'The open pull requests of the repository.'],
    ['Project', 'prNumber', 'Or a number', 'Type the number of a pull request.', 'For a pull request that is not in the list, for example an older one.'],
    ['Project', 'rangeBase', 'From', 'Where the change starts.', 'A branch, tag or commit, for example `main`. Only the changes after it are reviewed.'],
    ['Project', 'rangeHead', 'To', 'Where the change ends.', 'A branch, tag or commit, for example `feature/my-change`.'],
    ['Project', 'commitBranch', 'Branch', 'The branch whose commits are listed.', 'Choose a branch, then a commit from the list below.'],
    ['Project', 'commitList', 'Commits', 'Choose the one to review.', 'The newest commits of the branch.'],
    ['Project', 'providerSelect', 'Review with', 'An AI, or patterns only.', 'With **Google Gemini** or **SAP AI Core** every changed file is checked against all rules and gets explanations and fixes. **Patterns only** checks the rules that have a pattern, without AI. The default is what the server uses; your choice counts for this review only.'],
    ['Project', 'startButton', 'Start review', 'Runs in the background.', 'The review reads the changed lines, checks them against the project\'s rules and shows its progress. You can leave the page meanwhile.'],
    ['Project', 'reviewList', 'Reviews', 'Every review of the project.', 'Each row shows what was reviewed, when, the findings by severity and whether it passed the gate. Press one to open its findings.'],

    // ---- a review ----
    ['Review', 'downloadButton', 'Download', 'The report of the review.', '**PDF** of this review, a **PDF of all reviews** of the pull request, or **Markdown** to paste into the pull request.'],
    ['Review', 'sevFilter', 'Severity', 'Show blockers, majors, minors or info.', 'Shows only the findings of one severity. The gate counts blockers and majors.'],
    ['Review', 'findingList', 'Findings', 'Press one to see the code.', 'Each finding names the rule it breaks, the severity, the file and line, why it matters and a suggested fix.'],
    ['Review', 'fileSelect', 'File', 'Jump to a changed file.', 'Shows the changes of one file, with the findings in their lines.'],
    ['Review', 'diffScroll', 'The change', 'The changed lines with the findings.', 'Added lines are green, removed lines red. A finding is shown under the line it is about.'],
    ['Review', 'noteArea', 'Note', 'Why you accept or dismiss it.', 'Write what you will do or why the finding does not apply. **Will fix** accepts it; **Dismiss** asks for a reason. A finding dismissed once stays dismissed in later reviews of the project.'],

    // ---- guidelines ----
    ['Rules', 'importButton', 'Upload a guideline', 'Turn a coding guideline into rules.', 'Upload the client\'s coding guideline (PDF, Word, Markdown or text) or paste it. QuickDev proposes rules from it and you choose which to keep. Every rule remembers the section it comes from, so a finding can quote it.'],
    ['Rules', 'copyRulesButton', 'Copy from project', 'Use the guidelines of another project.', 'Projects of the same client share their standards. Rules with a code this project already has are left out.'],
    ['Rules', 'rulesTable', 'The rules of this project', 'Press one to edit it.', 'A rule has a code, a title, a severity, the files it applies to and, optionally, a pattern that finds it without AI. Switch a rule off in the first column without deleting it. Reviews of the project check only its own rules.'],

    // ---- settings ----
    ['Settings', 'setName', 'Project name', 'The name of the app.', 'Shown on Home, in the header and in reports.'],
    ['Settings', 'setDesc', 'Description', 'A line about the app.', 'Helps to tell projects apart; Home searches it too.'],
    ['Settings', 'pullFilesButton', 'Pull files', 'Get the newest files from Git.', 'Downloads the branch and folder and replaces the project\'s files with them, in the background. Changes made in QuickDev that were not exported are replaced: export or accept them first.'],
    ['Settings', 'setUrl', 'Address of the repository', 'GitHub or Azure DevOps.', 'For example `https://github.com/my-org/my-repo`.'],
    ['Settings', 'setAccess', 'Public or private', 'A public repository needs no token.', 'Choose **Private** and paste a token for a private repository, or to get past the GitHub limit of about 60 requests an hour.'],
    ['Settings', 'setToken', 'Access token', 'Leave empty to keep the stored one.', 'A personal access token. Reading is enough for reviews; to push from QuickDev it must be allowed to write. It is stored encrypted and never shown again.'],
    ['Settings', 'setBranch', 'Branch', 'Where the files come from.', 'Empty means the default branch of the repository. **Check** lists the branches.'],
    ['Settings', 'setFolder', 'Folder in the repository', 'For a repository with several apps.', 'For example `app/sales`: only that folder is imported and its path is cut off. Pull the files again after a change.'],
    ['Settings', 'checkRepoButton', 'Check', 'Test before you save.', 'Tests the address and the token and lists the branches. Nothing is saved.'],
    ['Settings', 'saveConnectionButton', 'Connect and test', 'Save the repository.', 'Tests the connection and saves it.'],
    ['Settings', 'gateBlocker', 'Gate: blockers', 'The most blockers a review may have.', 'A review with more blocker findings than this fails its gate. 0 means any blocker fails it.'],
    ['Settings', 'gateMajor', 'Gate: majors', 'The most majors a review may have.', 'A review with more major findings than this fails its gate.'],
    ['Settings', 'generalSwitch', 'General findings', 'Problems no rule covers.', 'On: the AI may also report bugs and risks that none of the project\'s rules describe.'],
    ['Settings', 'confSelect', 'Confidence', 'Hide unsure AI findings.', 'The lowest confidence of an AI finding that is shown: low, medium or high.'],
    ['Settings', 'maxFiles', 'Max files', 'How many files of a change are reviewed.', 'A very large pull request is cut to this many files.'],
    ['Settings', 'skipArea', 'Skip patterns', 'Files that are never reviewed.', 'One pattern per line, for example `docs/**` or `**/*.md`. Lock files and generated code are always left out.'],
  ],
}
