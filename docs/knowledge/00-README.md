<!--
The QuickDev guide: what the QuickDev Agent knows about the product (document grounding). The agent searches it
(tool search_docs) and answers "how do I ..." questions from it; the help topics of the apps are searched as well.

Rules for writing it:
- One file per area. "# " is the title of the file, every "## " section is one piece the search can find.
- "Page: area.section" right under a heading links the section to its page (areas and sections as in
  srv/lib/agent/tools.js SECTIONS). Every page must have a section: test/unit/knowledge.test.js checks it.
- Write for the user of QuickDev: what it is, when to use it, the steps, what can go wrong.
- A new feature, page or agent tool is not done until it is described here (the test also checks the agent tools).
-->
