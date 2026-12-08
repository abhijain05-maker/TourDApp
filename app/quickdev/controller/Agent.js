sap.ui.define(["qd/util/Icons", "quickdev/util/PageReader"], function (Icons, PageReader) {
	"use strict";

	// QuickDev Agent: the chat panel on the right of the shell (VBox "agentPanel" of App.view.xml).
	// The panel is drawn as plain DOM in one root element that is put back into the VBox each time UI5 renders it.
	// The server (QuickDevService.agent / agentConfirm) does the thinking; this file shows the conversation, the
	// options to click and the confirm cards of changes, and carries out what the agent does in the browser.

	const STORE = "quickdev.agent.chat";
	const READ_KEY = "quickdev.agent.readPage";
	const MAX_ADDED = 6;
	const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

	/** The markdown the agent writes: **bold**, *italic*, `code`, "- " lists, "### " headings, | tables |, line breaks. */
	function md(text) {
		const inline = (s) =>
			esc(s)
				.replace(/`([^`]+)`/g, "<code>$1</code>")
				.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
				.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
		const cellsOf = (line) =>
			line
				.trim()
				.replace(/^\||\|$/g, "")
				.split("|")
				.map((c) => c.trim());
		const out = [];
		let list = null;
		let table = null;
		const flush = () => {
			if (list) out.push(`<ul>${list.join("")}</ul>`);
			list = null;
			if (table) {
				const [head, ...rows] = table;
				out.push(
					`<div class="qdAgTableWrap"><table class="qdAgTable"><thead><tr>${head.map((h) => `<th>${inline(h)}</th>`).join("")}</tr></thead><tbody>${rows
						.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`)
						.join("")}</tbody></table></div>`
				);
			}
			table = null;
		};
		for (const line of String(text || "").split("\n")) {
			if (/^\s*\|.*\|\s*$/.test(line)) {
				if (/^\s*\|?\s*:?-{2,}/.test(line)) continue; // the |---|---| line
				if (list) flush();
				table = table || [];
				table.push(cellsOf(line));
				continue;
			}
			const item = line.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)$/);
			if (item) {
				if (table) flush();
				list = list || [];
				list.push(`<li>${inline(item[1])}</li>`);
				continue;
			}
			flush();
			const head = line.match(/^#{1,4}\s+(.*)$/);
			if (head) out.push(`<h4>${inline(head[1])}</h4>`);
			else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
		}
		flush();
		return out.join("");
	}

	const TONES = new Set(["ok", "bad", "warn", "info"]);
	const tone = (t) => (TONES.has(t) ? ` qdAgTone-${t}` : "");

	/** A button of a block: it asks the agent the next thing, or opens a page. */
	function actionHtml(a) {
		if (!a || !a.label) return "";
		if (typeof a.href === "string" && /^https?:\/\//i.test(a.href)) return `<a class="qdAgAct" href="${esc(a.href)}" target="_blank" rel="noopener">${esc(a.label)}</a>`;
		const data = typeof a.go === "string" ? `data-go="${esc(a.go)}"` : a.ask ? `data-say="${esc(a.ask)}"` : "";
		return data ? `<button type="button" class="qdAgAct${a.primary ? " qdAgActPrimary" : ""}" ${data}>${esc(a.label)}</button>` : "";
	}

	function cellHtml(c) {
		if (c == null || typeof c !== "object") return `<td>${esc(c)}</td>`;
		const text = esc(c.text);
		const inner = typeof c.go === "string" ? `<a href="#/${esc(c.go)}" data-go="${esc(c.go)}">${text}</a>` : text;
		return `<td class="${c.mono ? "qdAgMono" : ""}">${c.tone && c.tone !== "none" ? `<span class="qdAgPill${tone(c.tone)}">${inner}</span>` : inner}</td>`;
	}

	/** Tables, status cards and guide results the agent shows under its answer (srv/lib/agent/views.js makes them). */
	function blockHtml(b) {
		if (!b || !b.type) return "";
		const actions = (list) => ((list || []).length ? `<div class="qdAgActs">${list.map(actionHtml).join("")}</div>` : "");
		if (b.type === "table") {
			const withActions = (b.rows || []).some((r) => (r.actions || []).length);
			return `<div class="qdAgBlock">
				${b.title ? `<div class="qdAgBlockHead">${esc(b.title)}</div>` : ""}
				<div class="qdAgTableWrap"><table class="qdAgTable">
					<thead><tr>${(b.columns || []).map((c) => `<th>${esc(c)}</th>`).join("")}${withActions ? "<th></th>" : ""}</tr></thead>
					<tbody>${(b.rows || [])
						.map((r) => `<tr>${(r.cells || []).map(cellHtml).join("")}${withActions ? `<td class="qdAgRowActs">${(r.actions || []).map(actionHtml).join("")}</td>` : ""}</tr>`)
						.join("")}</tbody>
				</table></div>
				${b.more ? `<div class="qdAgActs">${actionHtml(b.more)}</div>` : ""}
			</div>`;
		}
		if (b.type === "card") {
			return `<div class="qdAgBlock qdAgCard${tone(b.tone)}">
				<div class="qdAgCardHead">${Icons.html(b.icon || "hint", "qdAgCardIcon")}<div class="qdAgCardTitles"><strong>${esc(b.title)}</strong>${b.subtitle ? `<span>${esc(b.subtitle)}</span>` : ""}</div></div>
				${(b.chips || []).length ? `<div class="qdAgChips">${b.chips.map((c) => `<span class="qdAgPill${tone(c.tone)}">${esc(c.text)}</span>`).join("")}</div>` : ""}
				${
					(b.kpis || []).length
						? `<div class="qdAgKpis">${b.kpis
								.map((k) => {
									const inner = `<span class="qdAgKpiV">${esc(k.value)}</span><span class="qdAgKpiL">${esc(k.label)}</span>`;
									return typeof k.go === "string" ? `<a class="qdAgKpi${tone(k.tone)}" href="#/${esc(k.go)}" data-go="${esc(k.go)}">${inner}</a>` : `<div class="qdAgKpi${tone(k.tone)}">${inner}</div>`;
								})
								.join("")}</div>`
						: ""
				}
				${(b.fields || []).length ? `<dl class="qdAgFields">${b.fields.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>` : ""}
				${actions(b.actions)}
			</div>`;
		}
		if (b.type === "docs") {
			return `<div class="qdAgBlock qdAgDocs">
				<div class="qdAgBlockHead">${Icons.html("course-book")} ${esc(b.title || "")}</div>
				${(b.items || [])
					.map((it) => `<div class="qdAgDoc"><strong>${esc(it.title)}</strong><p>${esc(it.text)}</p><div class="qdAgDocFoot"><span>${esc(it.source || "")}</span>${actionHtml(it.action)}</div></div>`)
					.join("")}
			</div>`;
		}
		return "";
	}

	const STEP_TEXT = {
		list_projects: "agStepProjects",
		project_status: "agStepStatus",
		design_status: "agStepDesign",
		repository_status: "agStepRepo",
		search_docs: "agStepDocs",
		list_pull_requests: "agStepPulls",
		list_branches: "agStepBranches",
		list_commits: "agStepCommits",
		list_reviews: "agStepReviews",
		review_findings: "agStepFindings",
		project_rules: "agStepRules",
		testing_status: "agStepTesting",
		list_test_cases: "agStepCases",
		list_runs: "agStepRuns",
		readiness_status: "agStepReadiness",
		cutover_status: "agStepCutover",
		cutover_tasks: "agStepTasks",
		readiness_items: "agStepChecklist",
		git_status: "agStepGit"
	};

	function Agent(app) {
		this.app = app;
		this.items = []; // { who: "user" | "agent", text, options, steps, card, state, error }
		this.history = []; // what the server needs to go on (the model's view of the conversation)
		this.expect = null; // the question the agent without AI asked
		this.busy = false;
		this.added = []; // things of the page the user added with "Ask AI": { title, where, text, data }
		this.readPage = true; // the agent sees the values of the open page
		try {
			this.readPage = localStorage.getItem(READ_KEY) !== "0";
		} catch (e) {
			/* on */
		}
		this._restore();
		this._build();
		const panel = app.byId("agentPanel");
		// UI5 renders the VBox again now and then (it is shown and hidden): put our root back each time
		panel.addEventDelegate({ onAfterRendering: () => this._attach() });
		this._attach();
		app.appModel().bindProperty("/loc").attachChange(() => this._renderContext());
		app.appModel().bindProperty("/project").attachChange(() => this._renderContext());
		app.appModel().bindProperty("/ai").attachChange(() => this._renderHead());
	}

	Agent.prototype = {
		t(key, args) {
			return this.app.text(key, args);
		},

		// ------------------------------------------------------------ DOM

		_build() {
			const root = document.createElement("div");
			root.className = "qdAgent";
			root.innerHTML = `
				<header class="qdAgentHead">
					<span class="qdAgentAvatar">${Icons.html("ai")}</span>
					<div class="qdAgentTitle"><strong>${esc(this.t("agentButton"))}</strong><span class="qdAgentSub"></span></div>
					<button type="button" class="qdAgentIconBtn" data-act="new" title="${esc(this.t("agNew"))}">${Icons.html("write-new")}</button>
					<button type="button" class="qdAgentIconBtn" data-act="close" title="${esc(this.t("agClose"))}">${Icons.html("decline")}</button>
				</header>
				<div class="qdAgentBody" role="log" aria-live="polite"></div>
				<div class="qdAgentContext"></div>
				<div class="qdAgentAdded" hidden></div>
				<form class="qdAgentComposer">
					<button type="button" class="qdAgentIconBtn qdAgentPick" data-act="pick" title="${esc(this.t("agPick"))}" aria-label="${esc(this.t("agPick"))}">${Icons.html("add")}</button>
					<textarea rows="1" placeholder="${esc(this.t("agPlaceholder"))}" aria-label="${esc(this.t("agPlaceholder"))}"></textarea>
					<button type="submit" class="qdAgentSend" title="${esc(this.t("agSend"))}">${Icons.html("paper-plane")}</button>
				</form>
				<div class="qdAgentFoot">${esc(this.t("agFoot"))}</div>`;
			this.root = root;
			this.body = root.querySelector(".qdAgentBody");
			this.input = root.querySelector("textarea");
			root.addEventListener("click", (e) => this._click(e));
			root.querySelector("form").addEventListener("submit", (e) => {
				e.preventDefault();
				this.send(this.input.value);
			});
			this.input.addEventListener("keydown", (e) => {
				if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
					e.preventDefault();
					this.send(this.input.value);
				} else if (e.key === "Escape") {
					this.app.onAgent();
				}
			});
			this.input.addEventListener("input", () => this._grow());
			this._renderHead();
			this._renderContext();
			this._renderAll();
		},

		_attach() {
			const dom = this.app.byId("agentPanel").getDomRef();
			if (dom && this.root.parentNode !== dom) dom.appendChild(this.root);
		},

		_grow() {
			this.input.style.height = "auto";
			this.input.style.height = Math.min(this.input.scrollHeight, 160) + "px";
		},

		focus() {
			setTimeout(() => {
				this._attach();
				this.input.focus();
				this._scroll();
			}, 60);
		},

		_scroll() {
			this.body.scrollTop = this.body.scrollHeight;
		},

		_renderHead() {
			const ai = this.app.appModel().getProperty("/ai") || {};
			const sub = this.root.querySelector(".qdAgentSub");
			sub.textContent = ai.ai ? this.t("agWith", [ai.label]) : this.t("agBasic");
			sub.classList.toggle("qdAgentSubOff", !ai.ai);
		},

		_loc() {
			const m = this.app.appModel();
			return { loc: m.getProperty("/loc") || {}, project: m.getProperty("/project") };
		},

		_renderContext() {
			const { loc, project } = this._loc();
			const el = this.root.querySelector(".qdAgentContext");
			if (!project) {
				el.innerHTML = "";
				el.hidden = true;
				return;
			}
			const where = this.app.crumbText(loc) || this.t("areaOverview");
			el.hidden = false;
			el.innerHTML = `${Icons.html("folder-blank")}<span>${esc(this.t("agContext", [project.name, where]))}</span><button type="button" class="qdAgentRead" data-act="read" aria-pressed="${this.readPage}" title="${esc(this.t("agReadTip"))}">${Icons.html(this.readPage ? "show" : "hide")} ${esc(this.t(this.readPage ? "agReadOn" : "agReadOff"))}</button>`;
			if (!this.items.length) this._renderAll();
		},

		// ------------------------------------------------------------ things added from the page

		/** Adds something of the page to the next question ("Ask AI"). */
		add(item) {
			if (!item || !(item.text || Object.keys(item.data || {}).length)) return;
			this.added = this.added.filter((a) => a.title !== item.title || a.text !== item.text).concat(item).slice(-MAX_ADDED);
			this._renderAdded();
			this.focus();
		},

		_renderAdded() {
			const el = this.root.querySelector(".qdAgentAdded");
			el.hidden = !this.added.length;
			el.innerHTML = this.added.length
				? `<div class="qdAgentChips">${this.added
						.map((a, i) => `<span class="qdAgentChip" title="${esc(a.where)}">${Icons.html("attachment")}<span>${esc(a.title)}</span><button type="button" data-drop="${i}" title="${esc(this.t("agDrop"))}" aria-label="${esc(this.t("agDrop"))}">${Icons.html("decline")}</button></span>`)
						.join("")}</div><div class="qdAgentOptions">${["agAskExplain", "agAskHow", "agAskRisk"].map((k) => `<button type="button" class="qdAgentOption" data-say="${esc(this.t(k))}">${esc(this.t(k))}</button>`).join("")}</div>`
				: "";
		},

		_toggleRead() {
			this.readPage = !this.readPage;
			try {
				localStorage.setItem(READ_KEY, this.readPage ? "1" : "0");
			} catch (e) {
				/* for this visit only */
			}
			this._renderContext();
		},

		_suggestions() {
			const { project } = this._loc();
			return project
				? [this.t("askNext"), this.t("agSugReview"), this.t("agSugRun"), this.t("agSugScan"), this.t("agSugFindings")]
				: [this.t("askStatus"), this.t("askReview"), this.t("askNewProject"), this.t("agSugAttention")];
		},

		_renderAll() {
			if (!this.items.length) {
				const ai = this.app.appModel().getProperty("/ai") || {};
				this.body.innerHTML = `
					<div class="qdAgentWelcome">
						<span class="qdAgentHero">${Icons.html("ai")}</span>
						<h3>${esc(this.t("agHello"))}</h3>
						<p>${esc(this.t("agIntro"))}</p>
						${ai.ai ? "" : `<p class="qdAgentNote">${esc(this.t("agNoAi"))}</p>`}
						<div class="qdAgentSuggest">${this._suggestions()
							.map((s) => `<button type="button" class="qdAgentSuggestion" data-say="${esc(s)}">${Icons.html("navigation-right-arrow")}<span>${esc(s)}</span></button>`)
							.join("")}</div>
					</div>`;
				return;
			}
			this.body.innerHTML = this.items.map((it, i) => this._itemHtml(it, i)).join("") + (this.busy ? this._typingHtml() : "");
			this._scroll();
		},

		_typingHtml() {
			const live = this._live;
			const steps = live && live.steps.length
				? `<div class="qdAgentSteps">${Icons.html("search")}<span>${esc(this.t("agLooking"))}</span>${[...new Set(live.steps.map((s) => s.tool))]
						.map((tool) => `<span class="qdAgentStep">${esc(STEP_TEXT[tool] ? this.t(STEP_TEXT[tool]) : tool)}</span>`)
						.join("")}</div>`
				: "";
			const secs = live && live.seconds >= 8 ? ` <span class="qdAgentSecs">${esc(this.t("agSeconds", [live.seconds]))}</span>` : "";
			const stop = live ? `<button type="button" class="qdAgentStop" data-act="stop" title="${esc(this.t("agStop"))}">${Icons.html("stop")} ${esc(this.t("agStop"))}</button>` : "";
			return `<div class="qdAgentMsg qdAgentMsgAgent qdAgentLive"><span class="qdAgentDot"></span><div class="qdAgentCol">${steps}<div class="qdAgentBubble qdAgentTyping"><i></i><i></i><i></i><span>${esc(this.t(this._typingText || "agThinking"))}${secs}</span>${stop}</div></div></div>`;
		},

		/** Only the "thinking" bubble changes while a turn runs in the background. */
		_renderLive() {
			const el = this.body.querySelector(".qdAgentLive");
			if (!el) return this._renderAll();
			el.outerHTML = this._typingHtml();
			this._scroll();
		},

		/** Waits for a turn that runs on the server (with AI), showing what it looks at. */
		async _poll(job) {
			const api = this.app.shell().api;
			this._live = { job, steps: [], seconds: 0 };
			this._renderLive();
			let wait = 600;
			for (;;) {
				await new Promise((r) => setTimeout(r, wait));
				wait = Math.min(wait + 200, 1500);
				if (!this._live || this._live.job !== job) throw Object.assign(new Error("stopped"), { stopped: true });
				const s = await api.agentStatus(job);
				this._live.steps = s.steps || [];
				this._live.seconds = s.seconds || 0;
				if (s.status === "done") return s.result;
				if (s.status === "failed") throw new Error(s.error || this.t("agEmpty"));
				if (s.status === "stopped") throw Object.assign(new Error("stopped"), { stopped: true });
				this._renderLive();
			}
		},

		_stop() {
			const live = this._live;
			if (!live) return;
			this._live = null;
			this.app.shell().api.agentStop(live.job).catch(() => {});
		},

		_itemHtml(it, i) {
			if (it.who === "user") {
				const added = (it.added || []).map((t) => `<span class="qdAgentChip">${Icons.html("attachment")}<span>${esc(t)}</span></span>`).join("");
				return `<div class="qdAgentMsg qdAgentMsgUser"><div class="qdAgentUserCol">${added ? `<div class="qdAgentChips">${added}</div>` : ""}<div class="qdAgentBubble">${esc(it.text)}</div></div></div>`;
			}
			const last = i === this.items.length - 1;
			const steps = (it.steps || []).length
				? `<div class="qdAgentSteps">${Icons.html("search")}<span>${esc(this.t("agLooked"))}</span>${[...new Set(it.steps.map((s) => s.tool))]
						.map((tool) => `<span class="qdAgentStep">${esc(STEP_TEXT[tool] ? this.t(STEP_TEXT[tool]) : tool)}</span>`)
						.join("")}</div>`
				: "";
			const options = last && !this.busy && (it.options || []).length ? `<div class="qdAgentOptions">${it.options.map((o) => `<button type="button" class="qdAgentOption" data-say="${esc(o)}">${esc(o)}</button>`).join("")}</div>` : "";
			const blocks = (it.blocks || []).map(blockHtml).join("");
			return `<div class="qdAgentMsg qdAgentMsgAgent${it.error ? " qdAgentMsgError" : ""}${blocks ? " qdAgentMsgWide" : ""}"><span class="qdAgentDot"></span><div class="qdAgentCol">${steps}${it.text ? `<div class="qdAgentBubble">${md(it.text)}</div>` : ""}${blocks}${it.card ? this._cardHtml(it, i) : ""}${options}</div></div>`;
		},

		_cardHtml(it, i) {
			const c = it.card;
			const state = it.state || "open";
			const foot =
				state === "open"
					? `<div class="qdAgentCardFoot"><button type="button" class="qdAgentBtn qdAgentBtnPrimary" data-confirm="${i}">${Icons.html("accept")} ${esc(c.button || this.t("agConfirm"))}</button><button type="button" class="qdAgentBtn" data-cancel="${i}">${esc(this.t("agCancel"))}</button></div>`
					: `<div class="qdAgentCardState qdAgentCardState-${state}">${Icons.html(state === "done" ? "sys-enter-2" : state === "running" ? "pending" : state === "failed" ? "error" : "sys-cancel")} ${esc(this.t("agState_" + state))}</div>`;
			return `<div class="qdAgentCard">
				<div class="qdAgentCardHead">${Icons.html("edit")}<strong>${esc(c.title)}</strong></div>
				<dl>${(c.lines || []).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>
				${foot}
			</div>`;
		},

		_click(e) {
			const el = e.target.closest("[data-act],[data-say],[data-confirm],[data-cancel],[data-go],[data-drop]");
			if (!el) return;
			e.preventDefault();
			if (el.dataset.go !== undefined) return this._act([{ type: "go", hash: el.dataset.go }]);
			if (el.dataset.drop !== undefined) {
				this.added.splice(Number(el.dataset.drop), 1);
				return this._renderAdded();
			}
			if (el.dataset.act === "pick") return this.app.pickForAgent();
			if (el.dataset.act === "read") return this._toggleRead();
			if (el.dataset.act === "close") return this.app.onAgent();
			if (el.dataset.act === "new") return this.reset();
			if (el.dataset.act === "stop") return this._stop();
			if (el.dataset.say) return this.send(el.dataset.say);
			if (el.dataset.confirm !== undefined) return this._confirm(Number(el.dataset.confirm));
			if (el.dataset.cancel !== undefined) return this._cancel(Number(el.dataset.cancel));
		},

		// ------------------------------------------------------------ conversation

		reset() {
			this.items = [];
			this.history = [];
			this.expect = null;
			this.added = [];
			this._renderAdded();
			this._save();
			this._renderAll();
			this.input.focus();
		},

		_context() {
			const { loc } = this._loc();
			// the page's own errors (diag.js): the agent troubleshoots what never reached the server
			const pageErrors = window.qdDiag ? window.qdDiag.recent(15) : [];
			return { projectID: loc.pid || null, area: loc.page === "home" ? "home" : loc.area || "", section: loc.section || "", pageErrors, page: this._page() };
		},

		/** The values the user sees (PageReader), unless reading is switched off. */
		_page() {
			if (!this.readPage) return "";
			try {
				const page = this.app.byId("pages").getCurrentPage();
				return PageReader.page(page && page.getDomRef());
			} catch (e) {
				return ""; // a question without the page is better than none
			}
		},

		async send(text) {
			text = String(text || "").trim();
			if (!text || this.busy) return;
			this.input.value = "";
			this._grow();
			// an open card that was not answered counts as cancelled
			for (const it of this.items) if (it.card && (!it.state || it.state === "open")) it.state = "cancelled";
			const context = Object.assign(this._context(), { attachments: this.added });
			this.items.push({ who: "user", text, added: this.added.map((a) => a.title) });
			this.added = [];
			this._renderAdded();
			this._run("agThinking", async () => {
				let r = await this.app.shell().api.agent({ text, history: this.history, context, expect: this.expect });
				// with AI the turn runs on the server in the background
				if (r.job) {
					try {
						r = await this._poll(r.job);
					} catch (e) {
						if (!e.stopped) throw e;
						this.items.push({ who: "agent", text: this.t("agStopped") });
						return;
					}
				}
				this.history = r.history || [];
				this.expect = r.expect || null;
				const blocks = Array.isArray(r.blocks) ? r.blocks : [];
				this.items.push({ who: "agent", text: r.reply || (r.pending || blocks.length ? "" : this.t("agEmpty")), options: r.options || [], blocks, steps: r.steps || [], card: r.pending ? r.pending.card : null, pending: r.pending || null });
				this._act(r.ui);
			});
		},

		async _confirm(i) {
			const it = this.items[i];
			if (!it || !it.pending || this.busy) return;
			it.state = "running";
			this._run("agWorking", async () => {
				try {
					const r = await this.app.shell().api.agentConfirm({ call: { tool: it.pending.tool, args: it.pending.args }, history: this.history, context: this._context() });
					it.state = r.failed ? "failed" : "done";
					if (r.history && r.history.length) this.history = r.history;
					this.items.push({ who: "agent", text: r.reply, options: r.options || [], error: !!r.failed });
					if (r.refresh) this.app.shell().refresh();
					this._act(r.ui);
				} catch (e) {
					it.state = "failed";
					throw e;
				}
			});
		},

		_cancel(i) {
			const it = this.items[i];
			if (!it || !it.pending) return;
			it.state = "cancelled";
			this.history.push({ role: "user", content: `[the user cancelled ${it.pending.tool}]` });
			this.items.push({ who: "agent", text: this.t("agCancelled"), options: [] });
			this._save();
			this._renderAll();
		},

		async _run(typing, fn) {
			this.busy = true;
			this._typingText = typing;
			this._renderAll();
			try {
				await fn();
			} catch (e) {
				this.items.push({ who: "agent", text: this.t("agError", [e.message]), error: true });
			} finally {
				this.busy = false;
				this._live = null;
				this._save();
				this._renderAll();
				this.input.focus();
			}
		},

		/** What the agent does in the browser: open a page, the recorder, the help. */
		_act(actions) {
			for (const a of actions || []) {
				if (!a) continue;
				if (a.type === "go" && typeof a.hash === "string") this.app.go(a.hash);
				else if (a.type === "recorder") this.app.onRecorder();
				else if (a.type === "help") this.app.showHelp();
				else if (a.type === "git" && a.projectID) this._watchGit(a.projectID);
				else if (a.type === "reload") this.app.reloadArea(a.what);
			}
			// on a phone the panel covers the page: get out of the way when the agent opened one
			if ((actions || []).some((a) => a && a.type === "go") && this.app.appModel().getProperty("/phone")) this.app.onAgent();
		},

		/** A pull, push or branch switch runs on the server: the chat says how it ended. */
		async _watchGit(projectID) {
			const say = (item) => {
				this.items.push(Object.assign({ who: "agent", options: [] }, item));
				// the model hears about it with the next question
				this.history.push({ role: "user", content: `[Git result] ${item.text}` });
				this._save();
				this._renderAll();
			};
			try {
				for (let i = 0; i < 400; i++) {
					await new Promise((r) => setTimeout(r, 1000));
					const job = await this.app.shell().api.gitJob(projectID);
					if (job && job.status === "running") continue;
					this.app.reloadArea("files");
					if (!job) return;
					if (job.status === "failed") {
						const blocks = (job.conflicts || []).length ? [{ type: "card", icon: "alert", tone: "warn", title: this.t("agGitConflict"), actions: [{ label: this.t("agGitFiles"), go: `p/${projectID}/files`, primary: true }] }] : [];
						return say({ text: job.text, error: true, blocks });
					}
					const r = job.result || {};
					const actions = [r.url ? { label: this.t("agGitCommit"), href: r.url } : null, r.pull && r.pull.url ? { label: this.t("agGitPull", [r.pull.number]), href: r.pull.url } : null].filter(Boolean);
					return say({ text: [job.text + "."].concat((r.notes || []).map((n) => "- " + n)).join("\n"), blocks: actions.length ? [{ type: "card", icon: "accept", tone: "ok", title: r.branch, actions }] : [] });
				}
			} catch (e) {
				say({ text: this.t("agError", [e.message]), error: true });
			}
		},

		// ------------------------------------------------------------ kept for the session (a reload keeps the chat)

		_save() {
			try {
				const items = this.items.slice(-60).map((it) => (it.state === "running" ? { ...it, state: "failed" } : it));
				sessionStorage.setItem(STORE, JSON.stringify({ items, history: this.history.slice(-30), expect: this.expect }));
			} catch (e) {
				/* not kept */
			}
		},

		_restore() {
			try {
				const s = JSON.parse(sessionStorage.getItem(STORE) || "null");
				if (s && Array.isArray(s.items)) {
					this.items = s.items;
					this.history = Array.isArray(s.history) ? s.history : [];
					this.expect = s.expect || null;
				}
			} catch (e) {
				/* start fresh */
			}
		}
	};

	return {
		create(app) {
			return new Agent(app);
		},
		md
	};
});
