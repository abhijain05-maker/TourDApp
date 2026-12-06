# Design: recordings, tours and help

## The QuickDev Recorder (browser extension)
Page: design.recordings
The QuickDev Recorder is a browser extension that records what you do in the running app (clicks, inputs, navigation) and sends it to the project. Pair it once: the Recorder button in the header shows the steps and a pairing code. Then open your app, start recording in the extension, do the flow, and stop: the recording appears under Recordings. Ask the agent "open the recorder".

## Recordings
Page: design.recordings
A recording is a flow done in the app. Its steps are matched with the controls QuickDev found in the project's files; steps it could not match are marked. A recording can be meant for a tour, a test or both. From a recording you generate a guided tour, wdi5 tests, or test cases.

## Guided tours
Page: design.tours
A guided tour leads users through a task in the app step by step, pointing at each control. Generate one from a recording ("Generate tour"; with AI the texts are written for users, without AI they are drafted from the steps), then edit the steps, texts and order in the tour editor. Checks warn about steps whose control is missing. Every save is a version that can be restored. "Apply to project" adds the tour player and the tour to the app's files (see Changes on the Files page).

## In-app help
Page: design.help
In-app help puts a ? next to the controls of the app, with a short text for each. Write topics per control (or let the browser extension and the AI draft them), check them on the screen, and apply them to the app's files. The help is shown in a panel at the side of the app, like the help of QuickDev itself.
