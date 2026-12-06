# Projects, Git and files

## Create a project
Page: home
"New project" on Home (or ask the agent "create a project") opens a wizard in three steps. 1 Name: the name of the app and a description. 2 Code: where the files come from, the Git repository (recommended) or an upload for a demo. 3 Guidelines: the rule packs the code is reviewed against, or the guidelines of another project of the same client. QuickDev then creates the project, connects the repository and pulls its files in the background.

## Connect a Git repository: public or private
Page: settings
The project's code comes from its Git repository on GitHub or Azure DevOps: Files, Readiness, Review and every generator read it. Paste the address of the repository (https://github.com/org/repo or https://dev.azure.com/org/project/_git/repo). A public repository needs no token: choose "Public". A private repository needs a personal access token: choose "Private" and paste it. "Check" tests the address before anything is saved and lists the branches. The token is tested, stored encrypted on the server and never shown again; it never goes through the AI or the chat.

## Access tokens
Page: settings
GitHub: a fine-grained personal access token with "Contents: read" and "Pull requests: read" on the repository (github.com/settings/personal-access-tokens/new). Azure DevOps: a personal access token with the scope "Code (Read)". QuickDev only reads; it never writes to the repository. Without a token GitHub allows only about 60 requests an hour from one server: teams should add a token even for public repositories.

## Branch and folder
Page: settings
The files come from one branch, the default branch unless you choose another one. A repository with several apps (a monorepo): give the folder of the app (Folder in the repository, for example app/sales); only that folder is imported and its path is cut off. Change both in Settings; then pull the files again.

## Pull the files from Git
Page: files
"Pull from Git" (Files, Settings, or ask the agent "pull the files") downloads the branch and replaces the project's files with it. It runs in the background; the state shows which commit the files are from and when. The same rules as an upload apply: node_modules, build output, .env and other secrets are left out, and files larger than 2 MB are skipped. Pulling replaces changes made in QuickDev that were not exported: export or accept them first.

## Upload a folder or zip (demo)
Page: files
Without a repository the files can be uploaded: Choose folder, Upload zip, Add files or Paste a file on the Files page. This is meant for demos and trials; a real project is connected to Git so its files stay current.

## The Files page
Page: files
Files shows the project's files as a tree with a filter, and the file that is open in an editor. Changes made in QuickDev (applying a tour or help to the app, editing by hand) are listed under Changes; each can be reverted or accepted, and the project can be exported as a zip with the changes. The numbers at the top count the views and controls QuickDev found; warnings say what could not be read.
