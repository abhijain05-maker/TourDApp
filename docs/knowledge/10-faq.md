# Questions and problems

## The repository is not found or needs a token
Page: settings
"does not let QuickDev read this repository without a token": the repository is private (or the address is wrong). Choose Private in Settings and add an access token. "rejected the token": the token is wrong or expired. "The token has no permission": give it Contents and Pull requests read (GitHub) or Code (Read) (Azure DevOps); to push from QuickDev it needs read and write.

## GitHub rate limit
Page: settings
Without a token GitHub allows about 60 requests an hour from the QuickDev server, shared by everyone. When they are used up, add a token (even for a public repository) or wait an hour.

## Pulling the files failed
Page: files
The state under Files and Settings says why: a folder that is not in the branch (correct Folder in the repository), a repository larger than 100 MB (choose the folder of the app), more than 5000 files, or no file of a UI5 app or CAP project. The files of the project stay as they were.

## The AI does not answer
Page: home
The header shows the AI in use. If it is off, the server has no TOURD_LLM_PROVIDER or key in .env. If the provider is busy or its quota is used up, features fall back to rules and the agent says so in its answer; try again later.
