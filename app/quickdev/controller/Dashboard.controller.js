sap.ui.define(["quickdev/controller/BaseController", "quickdev/util/Areas", "qd/util/Format", "qd/util/Icons"], function (BaseController, Areas, Format, Icons) {
	"use strict";

	const esc = Format.escape;
	// the steps of a project's life (srv/lib/quickdev/summary.js STEPS); every step but Files can be skipped
	const STAGES = ["spec", "files", "design", "review", "testing", "golive", "live"];

	// The project dashboard: "where are we". One card per area with its numbers and the next step, then what needs
	// attention across the areas, and what happened lately. Everything links into the areas.
	return BaseController.extend("quickdev.controller.Dashboard", {
		onInit() {
			this.initViewModel({ html: "", busy: false, error: "" });
			this.getView().addEventDelegate({ onclick: (e) => this._click(e), onsapenter: (e) => this._click(e) });
		},

		async show(loc) {
			const pid = loc.pid;
			const vm = this.viewModel();
			if (this._pid !== pid) vm.setProperty("/html", "");
			this._pid = pid;
			vm.setProperty("/error", "");
			const d = await this.attempt(() => this.shell().api.dashboard(pid), this._data ? "" : "/busy");
			if (!d || this._pid !== pid) return;
			this._data = d;
			vm.setProperty("/html", this._render(d));
			// files on their way from Git: look again until they are in
			clearTimeout(this._syncPoll);
			const c = d.review && d.review.connection;
			if (c && c.sync && c.sync.status === "running")
				this._syncPoll = setTimeout(() => {
					const loc = this.appModel().getProperty("/loc") || {};
					if (loc.page === "overview" && loc.pid === pid) this.show(loc);
				}, 2000);
		},

		autoRefresh: true,

		refreshPage() {
			return this.show({ pid: this._pid });
		},

		async _pull() {
			const r = await this.attempt(() => this.shell().api.syncFiles(this._pid));
			if (r) this.show({ pid: this._pid });
		},

		/** Leaves a step out for this project, or takes it back in; the dashboard then moves past it. */
		async _skip(step, skip) {
			const r = await this.attempt(() => this.shell().api.skipStep(this._pid, step, skip));
			if (!r) return;
			this.show({ pid: this._pid });
			// the menu shows skipped steps quieter
			this.shell().refresh();
		},

		_click(e) {
			const el = e.target.closest("[data-go],[data-ask],[data-pull],[data-skip],[data-unskip]");
			if (!el) return;
			e.preventDefault();
			if (el.dataset.skip) return this._skip(el.dataset.skip, true);
			if (el.dataset.unskip) return this._skip(el.dataset.unskip, false);
			if (el.dataset.pull !== undefined) return this._pull();
			if (el.dataset.ask) return this.getOwnerComponent().getRootControl().getController().ask(el.dataset.ask);
			this.go(el.dataset.go);
		},

		// ------------------------------------------------------------ rendering

		_link(area, section, extra) {
			return Areas.link(this._pid, area, section) + (extra || "");
		},

		_a(text, go, cls) {
			return `<a class="${cls || "qdLink"}" data-go="${esc(go)}" href="#/${esc(go)}">${esc(text)}</a>`;
		},

		_render(d) {
			const p = d.project;
			const skipped = (this._skipped = p.skipSteps || []);
			const areas = [this._design(d), this._review(d), this._testing(d), this._golive(d)];
			const stage = this._stage(d);
			const attention = this._attention(d);
			return `<div class="qdDashBody">
				<div class="qdDashHead">
					<span class="qdProjAvatar qdProjAvatarLg" style="--h:${Format.hue(p.name)}">${esc(Format.initials(p.name))}</span>
					<div class="qdDashTitle">
						<h1 class="qdH1Html">${esc(p.name)}</h1>
						<div class="qdDashMeta">${[p.appId ? `<span class="qdMono">${esc(p.appId)}</span>` : "", p.ui5Version ? `UI5 ${esc(p.ui5Version)}` : "", esc(this.text("createdAgo", [Format.ago(p.createdAt)]))]
							.filter(Boolean)
							.join(" · ")}</div>
						${p.description ? `<div class="qdDashDesc">${esc(p.description)}</div>` : ""}
					</div>
					<div class="qdDashActions">
						<button type="button" class="qdBtnAsk" data-ask="${esc(this.text("askNext"))}">${Icons.html("ai")} ${esc(this.text("askNext"))}</button>
						${this._a(this.text("settings"), this._link("settings"), "qdBtnGhost")}
					</div>
				</div>
				${this._codeBar(d)}
				${this._stepper(stage, skipped)}
				${this._spec(d, stage)}
				<div class="qdAreaGrid">${areas.join("")}</div>
				<div class="qdDashLower">
					<section class="qdPanel"><h2 class="qdPanelTitle">${Icons.html("alert")} ${esc(this.text("needsAttention"))}</h2>${
						attention.length
							? `<ul class="qdAttn">${attention
									.map((a) => `<li class="qdAttn-${a.level}"><a data-go="${esc(a.go)}" href="#/${esc(a.go)}"><span class="qdAttnDot"></span><span class="qdAttnText">${esc(a.text)}</span><span class="qdAttnArea">${esc(this.text(a.area))}</span></a></li>`)
									.join("")}</ul>`
							: `<div class="qdAllGood">${Icons.html("sys-enter-2")} ${esc(this.text("allGood"))}</div>`
					}</section>
					<section class="qdPanel"><h2 class="qdPanelTitle">${Icons.html("history")} ${esc(this.text("recentActivity"))}</h2>${this._activity(d.activity || [])}</section>
				</div>
			</div>`;
		},

		/** Where the code comes from: the Git repository, the branch and the state of the files (or how to connect it). */
		_codeBar(d) {
			const c = d.review && d.review.connection;
			if (!c)
				return `<div class="qdCodeBar qdCodeBar-none">${Icons.html("chain-link", "qdCodeIcon")}<div class="qdCodeMain"><b>${esc(this.text("codeNoRepo"))}</b><span>${esc(
					this.text(d.design.files ? "codeUploaded" : "codeNoFiles", [d.design.files])
				)}</span></div>${this._a(this.text("codeConnect"), this._link("settings"), "qdBtnGhost")}</div>`;
			const s = c.sync;
			const state = !s ? "none" : s.status;
			const what =
				state === "running"
					? `<span class="qdChip qdChip-running qdChipDot">${esc(this.text("codePulling"))}</span> ${esc(s.text || "")}`
					: state === "failed"
						? `<span class="qdChip qdChip-fail qdChipDot">${esc(this.text("codeFailed"))}</span> ${esc(s.text || "")}`
						: state === "ok"
							? `${esc(s.text || "")}${s.sha ? ` · <span class="qdMono">${esc(s.sha.slice(0, 7))}</span>` : ""}${s.at ? ` · ${esc(Format.ago(s.at))}` : ""}`
							: esc(this.text("codeNotPulled"));
			return `<div class="qdCodeBar qdCodeBar-${state}">${Icons.html(c.provider === "azure" ? "cloud" : "source-code", "qdCodeIcon")}<div class="qdCodeMain"><b>${esc(c.name)}</b><span class="qdMono">${esc(
				c.branch || c.defaultBranch || ""
			)}${c.folder ? " / " + esc(c.folder) : ""}</span><span class="qdCodeState">${what}</span></div>${
				state === "running" ? "" : `<button type="button" class="qdBtnGhost" data-pull>${Icons.html("download")} ${esc(this.text("codePull"))}</button>`
			}</div>`;
		},

		/** Which steps have their first thing (the same rules as stageOf in srv/lib/quickdev/summary.js). */
		_done(d) {
			const t = d.testing || {};
			return {
				spec: !!(d.spec && d.spec.documents),
				files: !!d.design.files,
				design: !!(d.design.tours || d.design.recordings || d.design.help),
				review: !!(d.review.connection && d.review.reviews),
				testing: !!(t.cases && t.cases.total),
				golive: !!(((d.golive.cutover && d.golive.cutover.plans) || []).length || (d.golive.readiness && d.golive.readiness.total))
			};
		},

		/** The first step that still needs its first thing and is not skipped for this project. */
		_stage(d) {
			const done = this._done(d);
			const skipped = d.project.skipSteps || [];
			// a project that has code already is past the specification
			done.spec = done.spec || done.files;
			return STAGES.slice(0, -1).find((s) => !done[s] && !skipped.includes(s)) || "live";
		},

		_stepper(stage, skipped) {
			const done = this._done(this._data);
			const steps = STAGES.slice(0, -1).map((s, i) => {
				const state = skipped.includes(s) ? "skipped" : done[s] ? "done" : s === stage ? "now" : "todo";
				const name = this.text("stage_" + s);
				const dot = state === "done" ? Icons.html("accept") : state === "skipped" ? Icons.html("media-forward") : i + 1;
				const title = state === "skipped" ? ` title="${esc(this.text("stepSkippedTitle", [name]))}"` : "";
				// every step but Files: a skipped step can be taken back in; the step the project is at can be skipped
				// (the specification always says "Skip": many projects start without one)
				const words = state === "now" || s === "spec";
				const toggle =
					s === "files" || state === "done"
						? ""
						: state === "skipped"
							? `<button type="button" class="qdStepToggle" data-unskip="${s}" title="${esc(this.text("stepUnskipTitle", [name]))}" aria-label="${esc(this.text("stepUnskipTitle", [name]))}">${Icons.html("undo")}</button>`
							: `<button type="button" class="qdStepToggle${words ? " qdStepToggleNow" : ""}" data-skip="${s}" title="${esc(this.text("stepSkipTitle", [name]))}" aria-label="${esc(this.text("stepSkipTitle", [name]))}">${words ? esc(this.text("stepSkip")) : Icons.html("media-forward")}</button>`;
				return `<span class="qdStepWrap qdStepWrap-${state}"><a class="qdStep qdStep-${state}" data-go="${esc(this._link(s))}" href="#/${esc(this._link(s))}"${title}><span class="qdStepDot">${dot}</span><span class="qdStepText">${esc(
					name
				)}</span></a>${toggle}</span>`;
			});
			return `<div class="qdStepper"><span class="qdStepperLabel">${esc(this.text("whereAreWe"))}</span>${steps.join('<span class="qdStepLine"></span>')}${
				stage === "live" ? `<span class="qdChip qdChip-pass qdChipDot">${esc(this.text("stage_live"))}</span>` : ""
			}</div>`;
		},

		/** One area card: icon, title, the main number, a few facts, the next step and the section links. */
		_card({ key, icon, value, unit, label, facts, next, sections, tone }) {
			const a = Areas.byKey[key];
			// an area the project does without: still there and usable, but quiet, and no next step is pushed
			const skipped = (this._skipped || []).includes(key);
			if (skipped) {
				tone = "";
				next = null;
			}
			const nextHtml = skipped
				? `<div class="qdNext qdNextSkipped">${Icons.html("media-forward")}<span>${esc(this.text("areaSkipped"))}</span><button type="button" class="qdLinkBtn" data-unskip="${key}">${esc(this.text("stepUnskip"))}</button></div>`
				: next
					? `<a class="qdNext" data-go="${esc(next.go)}" href="#/${esc(next.go)}">${Icons.html("arrow-right")}<span>${esc(next.text)}</span></a>`
					: `<div class="qdNext qdNextDone">${Icons.html("accept")}<span>${esc(this.text("upToDate"))}</span></div>`;
			return `<section class="qdAreaCard qdArea-${key} ${tone ? "qdTone-" + tone : ""}${skipped ? " qdAreaSkipped" : ""}">
				<header class="qdAreaHead">
					<a class="qdAreaTitle" data-go="${esc(this._link(key))}" href="#/${esc(this._link(key))}"><span class="qdAreaIcon">${Icons.html(icon)}</span><span>${esc(this.text(a.text))}</span></a>
					<span class="qdAreaHint">${esc(this.text(skipped ? "areaSkippedHint" : a.hint))}</span>
				</header>
				<div class="qdAreaMain"><span class="qdAreaValue">${esc(String(value))}</span>${unit ? `<span class="qdAreaUnit">${esc(unit)}</span>` : ""}<span class="qdAreaLabel">${esc(label)}</span></div>
				<ul class="qdFacts">${facts.map(([n, l, cls]) => `<li class="${cls || ""}"><b>${esc(String(n))}</b> ${esc(l)}</li>`).join("")}</ul>
				${nextHtml}
				<footer class="qdAreaLinks">${(a.sections || []).map((s) => this._a(this.text(s.text), s.link(this._pid), "qdSecLink")).join("")}</footer>
			</section>`;
		},

		/** The first step, above the area cards: the latest technical specification, or the way to write one. */
		_spec(d, stage) {
			const x = d.spec || { documents: 0 };
			const go = this._link("spec");
			const skipped = (this._skipped || []).includes("spec");
			const last = x.last;
			const btn = (text, icon, link, cls) => `<a class="${cls}" data-go="${esc(link)}" href="#/${esc(link)}">${Icons.html(icon)} ${esc(text)}</a>`;
			const state = last ? "has" : skipped ? "skipped" : stage === "spec" ? "now" : "open";
			const title = last ? last.title : this.text(skipped ? "areaSpec" : stage === "spec" ? "specStart" : "specNone");
			const text = last
				? [this.text("specVersion", [last.version]), x.documents > 1 ? this.text("specMore", [x.documents]) : "", Format.ago(last.at)].filter(Boolean).join(" · ")
				: this.text(skipped ? "areaSkipped" : "specStartText");
			const actions = last
				? btn(this.text("secSpecs"), "list", go, "qdBtnGhost") + btn(this.text("open"), "arrow-right", `p/${this._pid}/spec/doc/${last.ID}`, "qdBtnAsk")
				: skipped
					? `<button type="button" class="qdLinkBtn" data-unskip="spec">${esc(this.text("stepUnskip"))}</button>`
					: `<button type="button" class="qdBtnGhost" data-skip="spec">${Icons.html("media-forward")} ${esc(this.text("stepSkip"))}</button>` + btn(this.text("specWrite"), "ai", go, "qdBtnAsk");
			return `<section class="qdSpecBar qdSpecBar-${state} qdArea-spec"><span class="qdAreaIcon">${Icons.html("document-text")}</span><div class="qdSpecMain"><span class="qdSpecEyebrow">${esc(
				this.text("areaSpec")
			)}${last ? ` <span class="qdChip ${last.status === "Final" ? "qdChip-pass" : "qdChip-info"} qdChipDot">${esc(this.text(last.status === "Final" ? "state_final" : "state_draft"))}</span>` : ""}</span>${skipped && !last ? "" : `<b>${esc(title)}</b>`}<span>${esc(text)}</span></div><div class="qdSpecActions">${actions}</div></section>`;
		},

		_design(d) {
			const x = d.design;
			let next = null;
			if (!x.files) next = { text: this.text("nextUploadFiles"), go: this._link("files") };
			else if (!x.recordings) next = { text: this.text("nextRecord"), go: this._link("design", "recordings") };
			else if (!x.tours) next = { text: this.text("nextGenerateTour"), go: this._link("design", "tours") };
			else if (!x.help) next = { text: this.text("nextHelp"), go: this._link("design", "help") };
			return this._card({
				key: "design",
				icon: "learning-assistant",
				value: x.tours,
				label: this.text("toursLabel"),
				facts: [
					[x.recordings, this.text("factRecordings")],
					[x.help, this.text("factHelp")],
					[x.files, this.text("factFiles")]
				],
				next
			});
		},

		_testing(d) {
			const t = d.testing || { requirements: {}, cases: { results: {} }, runs: {} };
			const res = (t.cases && t.cases.results) || {};
			const executed = (res.passed || 0) + (res.failed || 0) + (res.blocked || 0);
			const pass = executed ? Math.round(((res.passed || 0) / executed) * 100) : null;
			const req = t.requirements || {};
			const uncovered = (req.verification && req.verification.uncovered) || 0;
			const cases = (t.cases && t.cases.total) || 0;
			let next = null;
			if (!req.total && !cases) next = { text: this.text("nextRequirements"), go: this._link("testing", "requirements") };
			else if (uncovered) next = { text: this.text("nextUncovered", [uncovered]), go: this._link("testing", "requirements", "&filter=uncovered") };
			else if (res.failed) next = { text: this.text("nextFailing", [res.failed]), go: this._link("testing", "cases") };
			else if (!t.runs || !t.runs.total) next = { text: this.text("nextRun"), go: this._link("testing", "runs") };
			return this._card({
				key: "testing",
				icon: "lab",
				value: pass === null ? cases : pass,
				unit: pass === null ? "" : "%",
				label: pass === null ? this.text("casesLabel") : this.text("passLabel"),
				tone: res.failed ? "bad" : pass === 100 ? "good" : "",
				facts: [
					[req.total || 0, this.text("factRequirements", [req.coveragePct || 0])],
					[cases, this.text("factCases", [(t.cases && t.cases.automationPct) || 0])],
					[res.failed || 0, this.text("factFailing"), res.failed ? "qdFactBad" : ""],
					[(t.runs && t.runs.total) || 0, this.text("factRuns")]
				],
				next
			});
		},

		_review(d) {
			const r = d.review;
			const last = (r.recent || []).find((x) => x.status === "done");
			const c = (last && last.counts) || {};
			let next = null;
			if (!r.connection) next = { text: this.text("nextConnect"), go: this._link("settings") };
			else if (!r.rules) next = { text: this.text("nextRules"), go: this._link("review", "rules") };
			else if (!r.reviews) next = { text: this.text("nextFirstReview"), go: this._link("review", "reviews", "?new=1") };
			else if (last && last.gate === "fail") next = { text: this.text("nextFixFindings", [last.code]), go: `p/${this._pid}/review/run/${last.ID}` };
			return this._card({
				key: "review",
				icon: "inspection",
				value: last ? (last.gate === "pass" ? this.text("passed") : this.text("changesNeeded")) : r.reviews,
				label: last ? this.text("lastReview", [last.code]) : this.text("reviewsLabel"),
				tone: last ? (last.gate === "pass" ? "good" : "bad") : "",
				facts: [
					[r.connection ? r.connection.name : "—", r.connection ? r.connection.providerLabel || "" : this.text("factNoRepo")],
					[r.rules, this.text("factRules")],
					[(c.blocker || 0) + (c.major || 0), this.text("factBlockers"), c.blocker ? "qdFactBad" : ""]
				],
				next
			});
		},

		_golive(d) {
			const rd = d.golive.readiness || {};
			const plans = (d.golive.cutover && d.golive.cutover.plans) || [];
			const gate = (d.golive.cutover && d.golive.cutover.gate) || {};
			const live = plans.map((x) => x.plan || x).filter((x) => x.status !== "done" && x.status !== "cancelled");
			const upcoming = live.filter((x) => x.plannedStart).sort((a, b) => String(a.plannedStart).localeCompare(String(b.plannedStart)))[0];
			const pct = rd.total ? Math.round((rd.progress || 0) * 100) : null;
			let next = null;
			if (!rd.total && !(rd.scan || rd.lastScan)) next = { text: this.text("nextScan"), go: this._link("golive", "readiness") };
			else if (rd.attention) next = { text: this.text("nextAttention", [rd.attention]), go: this._link("golive", "checklist") };
			else if (!plans.length) next = { text: this.text("nextPlan"), go: this._link("golive", "cutover") };
			else if (gate.blockerCount) next = { text: this.text("nextBlockers", [gate.blockerCount]), go: this._link("golive", "runbook") };
			return this._card({
				key: "golive",
				icon: "flight",
				value: pct === null ? plans.length : pct,
				unit: pct === null ? "" : "%",
				label: pct === null ? this.text("plansLabel") : this.text("readyLabel"),
				tone: rd.broken ? "bad" : pct === 100 ? "good" : "",
				facts: [
					[rd.total || 0, this.text("factChecks", [rd.open || 0])],
					[plans.length, this.text("factPlans")],
					[upcoming ? Format.date(upcoming.plannedStart) : "—", upcoming ? upcoming.name : this.text("factNoDate")]
				],
				next
			});
		},

		_attention(d) {
			const out = [];
			const t = d.testing || {};
			const res = (t.cases && t.cases.results) || {};
			if (res.failed) out.push({ level: "bad", area: "areaTesting", text: this.text("attnFailing", [res.failed]), go: this._link("testing", "cases") });
			const failing = (t.gaps && t.gaps.failing) || [];
			for (const c of failing.slice(0, 3)) out.push({ level: "bad", area: "areaTesting", text: `${c.code || ""} ${c.title || ""}`.trim(), go: `p/${this._pid}/test/case/${c.ID}` });
			const last = (d.review.recent || []).find((x) => x.status === "done");
			if (last && last.counts && last.counts.blocker) out.push({ level: "bad", area: "areaReview", text: this.text("attnBlockers", [last.counts.blocker, last.code]), go: `p/${this._pid}/review/run/${last.ID}` });
			const running = (d.review.recent || []).find((x) => x.status === "running");
			if (running) out.push({ level: "info", area: "areaReview", text: this.text("attnRunning", [running.code]), go: `p/${this._pid}/review/run/${running.ID}` });
			const rd = d.golive.readiness || {};
			if (rd.broken) out.push({ level: "bad", area: "areaGoLive", text: this.text("attnBroken", [rd.broken]), go: this._link("golive", "checklist") });
			else if (rd.attention) out.push({ level: "warn", area: "areaGoLive", text: this.text("attnAttention", [rd.attention]), go: this._link("golive", "checklist") });
			const gate = (d.golive.cutover && d.golive.cutover.gate) || {};
			if (gate.blockerCount) out.push({ level: "warn", area: "areaGoLive", text: this.text("attnGate", [gate.blockerCount]), go: this._link("golive", "cutover") });
			const uncovered = (t.requirements && t.requirements.verification && t.requirements.verification.uncovered) || 0;
			if (uncovered) out.push({ level: "warn", area: "areaTesting", text: this.text("attnUncovered", [uncovered]), go: this._link("testing", "requirements", "&filter=uncovered") });
			return out;
		},

		_activity(items) {
			if (!items.length) return `<div class="qdEmptyLine">${esc(this.text("noActivity"))}</div>`;
			const ICON = { spec: "document-text", recording: "record", tour: "journey-arrive", help: "sys-help", script: "syntax", review: "inspection", run: "play", cutover: "calendar", scan: "search" };
			const linkOf = (e) => {
				switch (e.type) {
					case "spec":
						return `p/${this._pid}/spec/doc/${e.ref}`;
					case "recording":
						return this._link("design", "recordings");
					case "tour":
						return `p/${this._pid}/design/tour/${e.ref}`;
					case "help":
						return this._link("design", "help");
					case "script":
						return `p/${this._pid}/test/scripts/${e.ref}`;
					case "review":
						return `p/${this._pid}/review/run/${e.ref}`;
					case "run":
						return `p/${this._pid}/test/run/${e.ref}`;
					case "cutover":
						return this._link("golive", "cutover");
					default:
						return this._link("golive", "readiness");
				}
			};
			const who = (by) => (by && by !== "anonymous" && by !== "privileged" ? ` · ${esc(by)}` : "");
			return `<ul class="qdFeed">${items
				.map(
					(e) => `<li><a data-go="${esc(linkOf(e))}" href="#/${esc(linkOf(e))}"><span class="qdFeedIcon qdFeed-${e.area}">${Icons.html(ICON[e.type] || "document")}</span><span class="qdFeedBody"><span class="qdFeedTitle">${esc(
						this.text("act_" + e.type)
					)}: ${esc(e.title || "")}</span><span class="qdFeedMeta">${esc(Format.ago(e.at))}${who(e.by)}</span></span>${e.state ? `<span class="qdFeedState qdFeedState-${esc(e.state)}">${esc(this.text("state_" + e.state))}</span>` : ""}</a></li>`
				)
				.join("")}</ul>`;
		}
	});
});
