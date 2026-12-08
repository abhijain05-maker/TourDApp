sap.ui.define(["quickreview/controller/BaseController", "quickreview/util/Format", "quickreview/util/Icons", "quickreview/util/DiffView"], function (BaseController, Format, Icons, DiffView) {
	"use strict";

	const esc = Format.escape;
	const POLL_MS = 1200;
	const SEVS = ["blocker", "major", "minor", "info"];

	return BaseController.extend("quickreview.controller.Review", {
		onInit() {
			this.initViewModel({
				review: { status: "" },
				error: "",
				findings: [],
				shown: [],
				sev: "all",
				sevText: { all: "", blocker: "", major: "", minor: "", info: "" },
				showDismissed: false,
				shownText: "",
				current: null,
				note: "",
				decidedText: "",
				focus: false,
				fileItems: [],
				fileKey: "",
				metaHtml: "",
				verdictHtml: "",
				summaryHtml: "",
				diffHtml: "",
				detailHtml: "",
				runningHtml: "",
				keysHtml: "",
				noFindingsText: "",
				emptyDetailText: ""
			});
			this._collapsed = {};
			this.getRouter().getRoute("review").attachPatternMatched(this._onShow, this);
			this.getRouter().attachRouteMatched((e) => {
				if (e.getParameter("name") !== "review") this._leave();
			});
			// clicks inside the HTML parts: a finding in the diff, a file header, a copy button
			this.getView().addEventDelegate({
				onclick: (e) => {
					const t = e.target;
					const note = t.closest && t.closest("[data-fid]");
					if (note) return this._select(note.dataset.fid, { scroll: false });
					const head = t.closest && t.closest("[data-toggle-file]");
					if (head) return this._toggleFile(head.dataset.toggleFile);
					const copy = t.closest && t.closest("[data-copy]");
					if (copy) return this._copy(copy.dataset.copy);
				}
			});
			this._onKey = (e) => this._key(e);
		},

		async _onShow(e) {
			const { id, rid } = e.getParameter("arguments");
			this._pid = id;
			this._rid = rid;
			window.addEventListener("keydown", this._onKey);
			await this.projectFromRoute(id);
			const vm = this.viewModel();
			vm.setProperty("/review", { status: "", code: "", title: "" });
			vm.setProperty("/current", null);
			vm.setProperty("/error", "");
			vm.setProperty("/keysHtml", this._keys());
			vm.setProperty("/emptyDetailText", this.text("pickFinding"));
			await this._load();
		},

		_leave() {
			window.removeEventListener("keydown", this._onKey);
			this._stopPolling();
		},

		onExit() {
			this._leave();
		},

		/** The Refresh button of QuickDev: decisions of others. The open finding stays open; a note that is not saved stays. */
		async refreshPage() {
			const vm = this.viewModel();
			const cur = vm.getProperty("/current");
			if (cur && (vm.getProperty("/note") || "") !== (cur.note || "")) return "unsaved";
			await this._load();
			if (cur) this._select(cur.ID, { scroll: true });
		},

		async _load() {
			const vm = this.viewModel();
			const r = await this.attempt(() => this.getApi().review(this._rid));
			if (!r) return;
			vm.setProperty("/review", r);
			vm.setProperty("/findings", r.findings);
			vm.setProperty("/metaHtml", this._meta(r));
			this._updateVerdict();
			if (r.status === "running") {
				vm.setProperty("/runningHtml", this._running(r));
				this._startPolling();
				return;
			}
			vm.setProperty("/summaryHtml", this._summary(r));
			vm.setProperty(
				"/fileItems",
				(r.diff.files || []).map((f, i) => ({
					key: String(i),
					text: f.path,
					info: (() => {
						const n = r.findings.filter((x) => x.file === f.path && x.state !== "dismissed").length;
						return n ? this.text("findingsN", [n]) : "+" + f.additions + " −" + f.deletions;
					})()
				}))
			);
			this._filter();
			// open on the first open finding, the most severe first
			const first = vm.getProperty("/shown")[0];
			if (first) this._select(first.ID, { scroll: true });
			else this._renderDiff();
		},

		// ---------------------------------------------------------------- polling a running review

		_startPolling() {
			if (this._timer) return;
			this._timer = setInterval(async () => {
				try {
					const s = await this.getApi().reviewStatus(this._rid);
					const vm = this.viewModel();
					vm.setProperty("/review/progress", s.progress);
					vm.setProperty("/review/phase", s.phase);
					vm.setProperty("/runningHtml", this._running(vm.getProperty("/review")));
					if (s.status !== "running") {
						this._stopPolling();
						this.getOwnerComponent().refresh();
						await this._load();
					}
				} catch (e) {
					this._stopPolling();
					this.viewModel().setProperty("/error", this.errorMessage(e));
				}
			}, POLL_MS);
		},

		_stopPolling() {
			if (this._timer) clearInterval(this._timer);
			this._timer = null;
		},

		_running(r) {
			const p = Math.max(3, r.progress || 0);
			const steps = [
				{ at: 5, text: this.text("runStep1") },
				{ at: 15, text: this.text("runStep2") },
				{ at: 20, text: this.text("runStep3", [this.providerLabel(r.provider)]) },
				{ at: 93, text: this.text("runStep4") }
			];
			return `<div class="qrRunInner">
				<div class="qrRunOrb"><div class="qrRunOrbInner">${Icons.html(r.provider === "rules" ? "syntax" : "ai")}</div></div>
				<div class="qrRunTitle">${esc(this.text("reviewing"))}</div>
				<div class="qrRunPhase">${esc(r.phase || "")}</div>
				<div class="qrRunBar"><span style="width:${p}%"></span></div>
				<ul class="qrRunSteps">${steps
					.filter((s) => r.provider !== "rules" || s.at < 20)
					.map((s, i, all) => {
						const next = all[i + 1];
						const state = p >= (next ? next.at : 100) ? "done" : p >= s.at ? "active" : "todo";
						return `<li class="qrRunStep-${state}">${state === "done" ? Icons.html("accept") : state === "active" ? '<span class="qrSpinner"></span>' : '<span class="qrRunDot"></span>'}<span>${esc(s.text)}</span></li>`;
					})
					.join("")}</ul>
			</div>`;
		},

		// ---------------------------------------------------------------- header, summary

		_meta(r) {
			const kind = { pr: this.text("kindPr"), range: this.text("kindRange"), commit: this.text("kindCommit") }[r.kind];
			const ref = r.kind === "pr" ? "#" + r.ref : r.ref.split("...").map(Format.short).join(" … ");
			const refHtml = r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener" class="qrMetaLink">${esc(kind)} ${esc(ref)} ${Icons.html("action")}</a>` : `<span>${esc(kind)} ${esc(ref)}</span>`;
			const parts = [refHtml];
			if (r.branch) parts.push(`<span class="qdMono">${esc(r.branch)}</span>${r.baseRef && r.kind === "pr" ? ` → <span class="qdMono">${esc(r.baseRef)}</span>` : ""}`);
			if (r.author) parts.push(`<span class="qrAvatar qrAvatarSm" style="--h:${Format.hue(r.author)}">${esc(Format.initials(r.author))}</span>${esc(r.author)}`);
			parts.push(esc(Format.ago(r.finishedAt || r.startedAt)));
			if (r.status === "done") parts.push(`${r.files} ${esc(this.text("files"))} · <span class="qrPlus">+${r.additions}</span> <span class="qrMinus">−${r.deletions}</span>`);
			parts.push(`${Icons.html(r.provider === "rules" ? "syntax" : "ai")} ${esc(this.providerLabel(r.provider))}`);
			return `<div class="qrMeta">${parts.map((p) => `<span class="qrMetaPart">${p}</span>`).join("")}</div>`;
		},

		_updateVerdict() {
			const r = this.viewModel().getProperty("/review");
			let html = "";
			if (r.status === "done") html = r.gate === "pass" ? `<span class="qrVerdict qrVerdict-pass">${Icons.html("accept")}${esc(this.text("passed"))}</span>` : `<span class="qrVerdict qrVerdict-fail">${Icons.html("alert")}${esc(this.text("changesNeeded"))}</span>`;
			else if (r.status === "running") html = `<span class="qdChip qdChip-running qdChipDot">${esc(this.text("running"))}</span>`;
			this.viewModel().setProperty("/verdictHtml", html);
		},

		_summary(r) {
			const c = r.counts || {};
			const s = r.summary || {};
			const tiles = SEVS.map((k) => `<div class="qrCount qrCount-${k}"><div class="qrCountN">${c[k] || 0}</div><div class="qrCountL">${esc(this.severityOf(k).label)}</div></div>`).join("");
			const list = (title, items, cls) => (items && items.length ? `<div class="qrSumList ${cls}"><div class="qrSumListTitle">${esc(title)}</div><ul>${items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul></div>` : "");
			const skipped = (r.diff && r.diff.skipped) || [];
			return `<div class="qrSummaryBody"><div class="qrCounts">${tiles}</div>
				${s.text ? `<p class="qrSumText">${esc(s.text)}</p>` : ""}
				${list(this.text("doneWell"), s.strengths, "qrSumGood")}
				${list(this.text("workOn"), s.focus, "qrSumFocus")}
				${skipped.length ? `<div class="qrSkipped" title="${esc(skipped.map((x) => x.path + " (" + x.reason + ")").join("\n"))}">${Icons.html("hide")} ${esc(skipped.length === 1 ? this.text("skipped1") : this.text("skippedN", [skipped.length]))}</div>` : ""}</div>`;
		},

		// ---------------------------------------------------------------- findings list

		onFilter() {
			this._filter();
			const shown = this.viewModel().getProperty("/shown");
			const cur = this.viewModel().getProperty("/current");
			if (cur && !shown.some((f) => f.ID === cur.ID)) {
				if (shown[0]) this._select(shown[0].ID, { scroll: true });
				else {
					this.viewModel().setProperty("/current", null);
					this._renderDiff();
				}
			} else this._renderDiff();
		},

		_filter() {
			const vm = this.viewModel();
			const all = vm.getProperty("/findings");
			const sev = vm.getProperty("/sev");
			const showDismissed = vm.getProperty("/showDismissed");
			const visible = all.filter((f) => showDismissed || f.state !== "dismissed");
			const rank = (f) => SEVS.indexOf(f.severity);
			const shown = visible.filter((f) => sev === "all" || f.severity === sev).sort((a, b) => rank(a) - rank(b) || a.file.localeCompare(b.file) || a.line - b.line);
			vm.setProperty("/shown", shown);
			const count = (k) => visible.filter((f) => f.severity === k).length;
			vm.setProperty("/sevText", { all: this.text("allN", [visible.length]), blocker: String(count("blocker")), major: String(count("major")), minor: String(count("minor")), info: String(count("info")) });
			vm.setProperty("/shownText", this.text("shownN", [shown.length, all.length]));
			vm.setProperty("/noFindingsText", all.length ? this.text("noMatch") : this.text("noFindingsAtAll"));
			this._markList();
		},

		findingRowHtml(f) {
			if (!f) return "";
			const state = f.state === "accepted" ? `<span class="qrRowState qrRowState-ok">${Icons.html("accept")}</span>` : f.state === "dismissed" ? `<span class="qrRowState">${Icons.html("decline")}</span>` : "";
			return `<div class="qrFRow qrFRow-${f.severity}${f.state !== "open" ? " qrFRowDone" : ""}"><span class="qrFBar"></span><div class="qrFMain"><div class="qrFTitle">${esc(f.title)}</div><div class="qrFMeta"><span class="qrFRule">${esc(f.ruleCode)}</span><span class="qrFFile" title="${esc(f.file)}">${esc(f.file.split("/").pop())}:${f.line}</span>${f.origin === "check" ? `<span class="qrFOrigin" title="${esc(this.text("patternCheck"))}">${Icons.html("syntax")}</span>` : ""}</div></div>${state}</div>`;
		},

		onPick(e) {
			const f = e.getParameter("listItem").getBindingContext("view").getObject();
			this._select(f.ID, { scroll: true });
		},

		_markList() {
			const list = this.byId("findingList");
			const cur = this.viewModel().getProperty("/current");
			if (!list) return;
			const item = cur && list.getItems().find((i) => i.getBindingContext("view") && i.getBindingContext("view").getProperty("ID") === cur.ID);
			if (item) {
				list.setSelectedItem(item);
				const dom = item.getDomRef();
				if (dom && dom.scrollIntoView) dom.scrollIntoView({ block: "nearest" });
			} else list.removeSelections(true);
		},

		// ---------------------------------------------------------------- selection, diff, detail

		_select(fid, { scroll }) {
			const vm = this.viewModel();
			const f = vm.getProperty("/findings").find((x) => x.ID === fid);
			if (!f) return;
			vm.setProperty("/current", f);
			vm.setProperty("/note", f.note || "");
			vm.setProperty("/decidedText", f.decidedAt ? this.text("decidedBy", [f.state === "accepted" ? this.text("willFix") : f.state === "dismissed" ? this.text("dismissed") : this.text("reopened"), f.decidedBy || this.text("someone"), Format.ago(f.decidedAt)]) : "");
			vm.setProperty("/detailHtml", this._detail(f));
			const files = vm.getProperty("/review/diff/files") || [];
			const idx = files.findIndex((x) => x.path === f.file);
			if (idx >= 0) vm.setProperty("/fileKey", String(idx));
			if (this._collapsed[f.file]) delete this._collapsed[f.file];
			this._renderDiff();
			this._markList();
			if (scroll) this._scrollTo("qrnote-" + f.ID);
		},

		_renderDiff() {
			const vm = this.viewModel();
			const files = vm.getProperty("/review/diff/files") || [];
			const shown = vm.getProperty("/findings").filter((f) => vm.getProperty("/showDismissed") || f.state !== "dismissed");
			const cur = vm.getProperty("/current");
			vm.setProperty(
				"/diffHtml",
				'<div class="qrDiffWrap">' +
					DiffView.render(files, shown, {
						selected: cur && cur.ID,
						collapsed: this._collapsed,
						severityLabel: (s) => this.severityOf(s).label,
						texts: { noPatch: this.text("noPatch"), willFix: this.text("willFix"), dismissed: this.text("dismissed") }
					}) +
					"</div>"
			);
		},

		_scrollTo(domId) {
			// the HTML is rendered asynchronously: wait for it
			let tries = 0;
			const go = () => {
				const el = document.getElementById(domId);
				if (el) {
					el.scrollIntoView({ block: "center", behavior: tries ? "smooth" : "auto" });
					return;
				}
				if (tries++ < 10) setTimeout(go, 50);
			};
			setTimeout(go, 30);
		},

		_detail(f) {
			const sev = this.severityOf(f.severity);
			const cat = this.categoryOf(f.category);
			const lines = f.endLine && f.endLine !== f.line ? `${f.line}–${f.endLine}` : String(f.line);
			// core:HTML needs one root element: it replaces only the first one on change.
			return `<div class="qrDetailBody"><div class="qrDetailHead">
					<div class="qrDetailChips"><span class="qdChip qdChip-${f.severity} qdChipDot">${esc(sev.label)}</span><span class="qdChip">${Icons.html(cat.icon || "checklist-item")} ${esc(cat.label)}</span>${f.origin === "check" ? `<span class="qdChip">${Icons.html("syntax")} ${esc(this.text("patternCheck"))}</span>` : f.confidence ? `<span class="qdChip">${esc(this.text("confidence", [f.confidence]))}</span>` : ""}</div>
					<h2 class="qrDetailTitle">${esc(f.title)}</h2>
					<div class="qrDetailWhere">${Icons.html("document")} <span class="qdMono">${esc(f.file)}</span> · ${esc(this.text("lineN", [lines]))}</div>
				</div>
				<div class="qrRuleBox"><span class="qrRuleCode">${esc(f.ruleCode)}</span><span class="qrRuleTitle">${esc(f.ruleCode === "GEN" ? this.text("generalFinding") : f.ruleTitle || "")}</span></div>
				${f.explanation ? `<div class="qrSectionLabel">${esc(this.text("why"))}</div><p class="qrExplain">${esc(f.explanation)}</p>` : ""}
				${f.snippet ? `<div class="qrSectionLabel">${esc(this.text("code"))}<button class="qrCopy" data-copy="snippet" type="button">${Icons.html("copy")} ${esc(this.text("copy"))}</button></div><pre class="qdCode">${esc(f.snippet)}</pre>` : ""}
				${f.suggestion ? `<div class="qrSectionLabel qrFixLabel">${Icons.html("lightbulb")} ${esc(this.text("suggestedFix"))}<button class="qrCopy" data-copy="suggestion" type="button">${Icons.html("copy")} ${esc(this.text("copy"))}</button></div><pre class="qdCode qdCodeFix">${esc(f.suggestion)}</pre>` : ""}</div>`;
		},

		_keys() {
			const k = (key, text) => `<span><kbd class="qdKbd">${key}</kbd> ${esc(text)}</span>`;
			return `<div class="qrKeys">${k("J", this.text("keyNext"))}${k("K", this.text("keyPrev"))}${k("A", this.text("willFix"))}${k("D", this.text("dismiss"))}${k("F", this.text("focusMode"))}</div>`;
		},

		async _copy(what) {
			const f = this.viewModel().getProperty("/current");
			if (!f) return;
			try {
				await navigator.clipboard.writeText(f[what] || "");
				this.toast(this.text("copied"));
			} catch (e) {
				this.toast(this.text("copyFailed"));
			}
		},

		_toggleFile(path) {
			this._collapsed[path] = !this._collapsed[path];
			this._renderDiff();
		},

		onFileJump(e) {
			const key = e.getParameter("selectedItem") && e.getParameter("selectedItem").getKey();
			if (key === undefined || key === null) return;
			const files = this.viewModel().getProperty("/review/diff/files") || [];
			const file = files[Number(key)];
			if (file && this._collapsed[file.path]) {
				delete this._collapsed[file.path];
				this._renderDiff();
			}
			this._scrollTo("qrfile-" + key);
		},

		onFocus() {
			this.byId("bench").toggleStyleClass("qrFocus", !!this.viewModel().getProperty("/focus"));
		},

		// ---------------------------------------------------------------- decisions

		async _decide(state, note) {
			const vm = this.viewModel();
			const f = vm.getProperty("/current");
			if (!f) return;
			const res = await this.attempt(() => this.getApi().setFinding(f.ID, state, note !== undefined ? note : vm.getProperty("/note")));
			if (!res) return;
			const findings = vm.getProperty("/findings").map((x) => (x.ID === f.ID ? res.finding : x));
			vm.setProperty("/findings", findings);
			vm.setProperty("/review/counts", res.counts);
			vm.setProperty("/review/gate", res.gate);
			this._updateVerdict();
			vm.setProperty("/summaryHtml", this._summary(vm.getProperty("/review")));
			this._filter();
			// move on to the next open finding, as a reviewer works down the list
			const shown = vm.getProperty("/shown");
			const next = state !== "open" ? shown.find((x) => x.state === "open" && x.ID !== f.ID) : null;
			this._select(next ? next.ID : res.finding.ID, { scroll: !!next });
			this.getOwnerComponent().refresh();
		},

		onAccept() {
			this._decide("accepted");
		},

		onDismiss(e) {
			const item = e.getParameter("item");
			const reason = item.getText();
			const typed = this.viewModel().getProperty("/note").trim();
			const isNoteOnly = reason === this.text("reasonNote");
			this._decide("dismissed", isNoteOnly ? typed : typed ? reason + ": " + typed : reason);
		},

		onReopen() {
			this._decide("open");
		},

		_key(e) {
			if (this.viewModel().getProperty("/review/status") !== "done") return;
			const tag = (e.target && e.target.tagName) || "";
			if (/INPUT|TEXTAREA|SELECT/.test(tag) || e.target.isContentEditable || e.ctrlKey || e.metaKey || e.altKey) return;
			const vm = this.viewModel();
			const shown = vm.getProperty("/shown");
			const cur = vm.getProperty("/current");
			const at = cur ? shown.findIndex((f) => f.ID === cur.ID) : -1;
			const k = e.key.toLowerCase();
			if (k === "j" && shown.length) this._select(shown[Math.min(shown.length - 1, at + 1)].ID, { scroll: true });
			else if (k === "k" && shown.length) this._select(shown[Math.max(0, at - 1)].ID, { scroll: true });
			else if (k === "a" && cur) this.onAccept();
			else if (k === "d" && cur) this._decide("dismissed", vm.getProperty("/note").trim() || this.text("reasonNotApplicable"));
			else if (k === "f") {
				vm.setProperty("/focus", !vm.getProperty("/focus"));
				this.onFocus();
			} else return;
			e.preventDefault();
		},

		// ---------------------------------------------------------------- header actions

		onBack() {
			this.getRouter().navTo("project", { id: this._pid });
		},

		_download(type, all) {
			const a = document.createElement("a");
			a.href = this.getApi().reportUrl(this._rid, type, all);
			a.download = "";
			document.body.appendChild(a);
			a.click();
			a.remove();
		},

		onDownloadPdf() {
			this._download("pdf", false);
		},

		onDownloadPdfAll() {
			this._download("pdf", true);
		},

		onDownloadMd() {
			this._download("md", false);
		},

		async onRunAgain() {
			const r = this.viewModel().getProperty("/review");
			const body = { projectID: this._pid, kind: r.kind, provider: this.appModel().getProperty("/provider"), model: null };
			if (r.kind === "pr") body.number = Number(r.ref);
			else if (r.kind === "commit") body.sha = r.ref;
			else {
				const [base, head] = r.ref.split("...");
				Object.assign(body, { base, head });
			}
			const res = await this.attempt(() => this.getApi().startReview(body));
			if (res) this.getRouter().navTo("review", { id: this._pid, rid: res.ID });
		},

		async onDelete() {
			const r = this.viewModel().getProperty("/review");
			if (!(await this.confirm(this.text("deleteReviewConfirm", [r.code]), this.text("deleteReview"), this.text("delete")))) return;
			if ((await this.attempt(() => this.getApi().deleteReview(this._rid))) === undefined) return;
			this.getOwnerComponent().refresh();
			this.getRouter().navTo("project", { id: this._pid });
		}
	});
});
