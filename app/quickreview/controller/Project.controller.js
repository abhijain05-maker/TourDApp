sap.ui.define(["quickreview/controller/BaseController", "quickreview/util/Format", "quickreview/util/Icons"], function (BaseController, Format, Icons) {
	"use strict";

	const esc = Format.escape;
	const POLL_MS = 1500;

	return BaseController.extend("quickreview.controller.Project", {
		onInit() {
			this.initViewModel({
				loaded: false,
				project: null,
				connection: null,
				rules: 0,
				reviews: [],
				error: "",
				form: { provider: "github", url: "", token: "", access: "public" },
				connecting: false,
				showNew: false,
				starting: false,
				kind: "pr",
				pulls: [],
				pullsEmpty: "",
				loadingPulls: false,
				number: "",
				branches: [],
				branch: "",
				commitList: [],
				loadingCommits: false,
				sha: "",
				refs: [],
				base: "",
				head: "",
				model: "",
				modelPlaceholder: "",
				canStart: false,
				selectionText: "",
				progressHtml: "",
				sideHtml: ""
			});
			this.getRouter().getRoute("project").attachPatternMatched(this._onShow, this);
			this.getRouter().attachRouteMatched((e) => {
				if (e.getParameter("name") !== "project") this._stopPolling();
			});
			const vm = this.viewModel();
			["/kind", "/number", "/base", "/head", "/sha"].forEach((p) => vm.bindProperty(p).attachChange(() => this._updateStart()));
			this.appModel().bindProperty("/provider").attachChange(() => this._updateModel());
			this.appModel().bindProperty("/providers").attachChange(() => this._updateModel());
		},

		async _onShow(e) {
			const args = e.getParameter("arguments");
			const query = args["?query"] || {};
			const vm = this.viewModel();
			if (this._id !== args.id) {
				vm.setProperty("/loaded", false);
				vm.setProperty("/connection", null);
				vm.setProperty("/reviews", []);
				vm.setProperty("/pulls", []);
				vm.setProperty("/form", { provider: "github", url: "", token: "" });
			}
			this._id = args.id;
			await this.projectFromRoute(args.id);
			await this._load();
			if (query.new) vm.setProperty("/showNew", true);
			this._updateModel();
			this._updateStart();
		},

		async _load() {
			const vm = this.viewModel();
			await this.attempt(async () => {
				const [info, reviews] = await Promise.all([this.getApi().projectInfo(this._id), this.getApi().reviews(this._id)]);
				vm.setProperty("/project", info.project);
				vm.setProperty("/connection", info.connection);
				vm.setProperty("/rules", info.rules);
				vm.setProperty("/reviews", reviews);
				vm.setProperty("/showNew", vm.getProperty("/showNew") || !reviews.length);
				vm.setProperty("/progressHtml", this._progress(info));
				vm.setProperty("/sideHtml", this._side());
				if (info.connection) this._loadRepo();
				this._pollIfRunning();
			});
			vm.setProperty("/loaded", true);
		},

		/** Pull requests, branches and recent commits for the pickers. */
		async _loadRepo() {
			const vm = this.viewModel();
			const api = this.getApi();
			vm.setProperty("/loadingPulls", true);
			api.pulls(this._id, "open")
				.then((pulls) => {
					vm.setProperty("/pulls", pulls);
					vm.setProperty("/pullsEmpty", this.text("noOpenPulls"));
				})
				.catch((e) => {
					vm.setProperty("/pulls", []);
					vm.setProperty("/pullsEmpty", this.errorMessage(e));
				})
				.finally(() => vm.setProperty("/loadingPulls", false));
			try {
				const branches = await api.branches(this._id);
				const def = vm.getProperty("/connection/defaultBranch");
				branches.sort((a, b) => (a.name === def ? -1 : b.name === def ? 1 : a.name.localeCompare(b.name)));
				vm.setProperty("/branches", branches);
				if (!vm.getProperty("/branch")) vm.setProperty("/branch", def || (branches[0] && branches[0].name) || "");
				if (!vm.getProperty("/base")) vm.setProperty("/base", def || "");
				await this._loadCommits();
			} catch (e) {
				vm.setProperty("/branches", []);
			}
		},

		async _loadCommits() {
			const vm = this.viewModel();
			vm.setProperty("/loadingCommits", true);
			try {
				const commits = await this.getApi().commits(this._id, vm.getProperty("/branch"));
				vm.setProperty("/commitList", commits);
				const branches = vm.getProperty("/branches");
				vm.setProperty(
					"/refs",
					branches.map((b) => ({ key: b.name, info: this.text("branch") })).concat(commits.slice(0, 25).map((c) => ({ key: c.short, info: c.message.slice(0, 60) })))
				);
			} catch (e) {
				vm.setProperty("/commitList", []);
			} finally {
				vm.setProperty("/loadingCommits", false);
			}
		},

		_progress(info) {
			const steps = [
				{ title: this.text("stepConnect"), state: info.connection ? "done" : "active" },
				{ title: this.text("stepRules"), state: info.rules ? "done" : info.connection ? "active" : "todo" },
				{ title: this.text("stepReview"), state: info.reviews ? "done" : "todo" }
			];
			return (
				'<ol class="qrProgress">' +
				steps
					.map(
						(s, i) =>
							`<li class="qrProgressStep qrProgress-${s.state}"><span class="qrProgressNum">${s.state === "done" ? Icons.html("accept") : i + 1}</span><span>${esc(s.title)}</span></li>`
					)
					.join('<li class="qrProgressLine" aria-hidden="true"></li>') +
				"</ol>"
			);
		},

		_side() {
			const item = (icon, title, text) =>
				`<div class="qrSideItem">${Icons.html(icon, "qrSideIcon")}<div><div class="qrSideTitle">${esc(title)}</div><div class="qrSideText">${esc(text)}</div></div></div>`;
			return (
				'<div class="qdCard qdCardPad qrSideCard">' +
				`<div class="qrSideHead">${esc(this.text("sideTitle"))}</div>` +
				item("locked", this.text("side1Title"), this.text("side1Text")) +
				item("course-book", this.text("side2Title"), this.text("side2Text")) +
				item("inspection", this.text("side3Title"), this.text("side3Text")) +
				"</div>"
			);
		},

		statusChip(c) {
			if (!c) return "<span></span>";
			return c.status === "ok"
				? `<span class="qdChip qdChip-ok qdChipDot" title="${esc(c.statusText || "")}">${esc(this.text("connected"))}</span>`
				: `<span class="qdChip qdChip-fail qdChipDot" title="${esc(c.statusText || "")}">${esc(this.text("connectionProblem"))}</span>`;
		},

		// ---------------------------------------------------------------- connect

		async onConnect() {
			const vm = this.viewModel();
			const f = vm.getProperty("/form");
			if (!f.url || (f.access === "token" && !f.token)) return;
			const conn = await this.attempt(() => this.getApi().saveConnection(this._id, f.url.trim(), f.provider, { access: f.access, token: f.token.trim() }), "/connecting");
			if (!conn) return;
			vm.setProperty("/form/token", "");
			this.toast(this.text("connectedToast", [conn.name]));
			await this.getOwnerComponent().refresh();
			vm.setProperty("/showNew", true);
			await this._load();
		},

		onGoRules() {
			this.getRouter().navTo("guidelines", { id: this._id });
		},

		onRefresh() {
			this._load();
		},

		autoRefresh: true,

		/** The Refresh button of QuickDev. quiet (a change in another tab): the reviews only, no requests to GitHub. */
		async refreshPage(quiet) {
			if (!quiet) return this._load();
			const id = this._id;
			const reviews = await this.getApi().reviews(id).catch(() => null);
			if (!reviews || id !== this._id) return;
			this.viewModel().setProperty("/reviews", reviews);
			this._pollIfRunning();
		},

		onToggleNew() {
			const vm = this.viewModel();
			vm.setProperty("/showNew", !vm.getProperty("/showNew"));
		},

		// ---------------------------------------------------------------- choose what to review

		onKind() {
			this._updateStart();
		},

		onPull(e) {
			const p = e.getParameter("listItem").getBindingContext("view").getObject();
			this.viewModel().setProperty("/number", String(p.number));
		},

		onCommit(e) {
			const c = e.getParameter("listItem").getBindingContext("view").getObject();
			this.viewModel().setProperty("/sha", c.sha);
		},

		onBranch() {
			this.viewModel().setProperty("/sha", "");
			this._loadCommits();
		},

		onProvider(e) {
			this.getOwnerComponent().setProvider(e.getSource().getSelectedKey());
		},

		_updateModel() {
			const id = this.appModel().getProperty("/provider");
			const p = (this.appModel().getProperty("/providers") || []).find((x) => x.id === id);
			this.viewModel().setProperty("/modelPlaceholder", p && p.model ? this.text("modelDefault", [p.model]) : this.text("modelRequired"));
		},

		_updateStart() {
			const vm = this.viewModel();
			const kind = vm.getProperty("/kind");
			let ok = false;
			let text = "";
			if (kind === "pr") {
				const n = Number(vm.getProperty("/number"));
				ok = Number.isInteger(n) && n > 0;
				const pr = vm.getProperty("/pulls").find((p) => p.number === n);
				text = ok ? (pr ? `#${n} · ${pr.title}` : `#${n}`) : this.text("pickPr");
				// keep the list selection in step with the number field
				const list = this.byId("pullList");
				if (list) {
					const item = list.getItems().find((i) => i.getBindingContext("view") && i.getBindingContext("view").getProperty("number") === n);
					if (item) list.setSelectedItem(item);
					else list.removeSelections(true);
				}
			} else if (kind === "range") {
				const base = vm.getProperty("/base").trim();
				const head = vm.getProperty("/head").trim();
				ok = !!base && !!head && base !== head;
				text = ok ? `${Format.short(base)} → ${Format.short(head)}` : this.text("pickRange");
			} else {
				const sha = vm.getProperty("/sha");
				ok = !!sha;
				const c = vm.getProperty("/commitList").find((x) => x.sha === sha);
				text = ok ? `${Format.short(sha)} · ${c ? c.message : ""}` : this.text("pickCommit");
			}
			vm.setProperty("/canStart", ok);
			vm.setProperty("/selectionText", text);
		},

		async onStart() {
			const vm = this.viewModel();
			if (!vm.getProperty("/canStart")) return;
			const kind = vm.getProperty("/kind");
			const body = { projectID: this._id, kind, provider: this.appModel().getProperty("/provider"), model: vm.getProperty("/model").trim() || null };
			if (kind === "pr") body.number = Number(vm.getProperty("/number"));
			if (kind === "commit") body.sha = vm.getProperty("/sha");
			if (kind === "range") Object.assign(body, { base: vm.getProperty("/base").trim(), head: vm.getProperty("/head").trim() });
			const res = await this.attempt(() => this.getApi().startReview(body), "/starting");
			if (!res) return;
			this.getOwnerComponent().refresh();
			this.getRouter().navTo("review", { id: this._id, rid: res.ID });
		},

		// ---------------------------------------------------------------- history

		pullHtml(p) {
			if (!p) return "";
			return `<div class="qrPickRow">${Icons.html("merge", "qrPickIcon")}<div class="qrPickMain"><div class="qrPickTitle"><span class="qrPickNum">#${p.number}</span> ${esc(p.title)}${p.draft ? ` <span class="qdChip">${esc(this.text("draft"))}</span>` : ""}</div><div class="qrPickMeta">${esc(p.author)} · <span class="qdMono">${esc(p.source)}</span> → <span class="qdMono">${esc(p.target)}</span> · ${esc(Format.ago(p.updatedAt))}</div></div></div>`;
		},

		commitHtml(c) {
			if (!c) return "";
			return `<div class="qrPickRow"><span class="qrPickSha qdMono">${esc(c.short)}</span><div class="qrPickMain"><div class="qrPickTitle">${esc(c.message)}</div><div class="qrPickMeta">${esc(c.author)} · ${esc(Format.ago(c.date))}</div></div></div>`;
		},

		reviewRowHtml(r) {
			if (!r) return "";
			const kindIcon = Icons.html({ pr: "merge", range: "process", commit: "commit" }[r.kind] || "commit");
			let verdict;
			if (r.status === "running")
				verdict = `<span class="qdChip qdChip-running qdChipDot">${esc(this.text("running"))} ${r.progress || 0}%</span>`;
			else if (r.status === "failed") verdict = `<span class="qdChip qdChip-fail">${esc(this.text("failed"))}</span>`;
			else if (r.gate === "pass") verdict = `<span class="qdChip qdChip-pass qdChipDot">${esc(this.text("passed"))}</span>`;
			else verdict = `<span class="qdChip qdChip-fail qdChipDot">${esc(this.text("changesNeeded"))}</span>`;
			const c = r.counts || {};
			const counts =
				r.status === "done"
					? ["blocker", "major", "minor", "info"]
							.filter((s) => c[s])
							.map((s) => `<span class="qdChip qdChip-${s}">${c[s]}</span>`)
							.join("") || `<span class="qrClean">${esc(this.text("noFindings"))}</span>`
					: r.status === "running"
						? `<span class="qrRowProgress"><span style="width:${Math.max(4, r.progress || 0)}%"></span></span>`
						: `<span class="qrRowError" title="${esc(r.error || "")}">${esc((r.error || "").slice(0, 80))}</span>`;
			const who = r.author ? `<span class="qrAvatar" style="--h:${Format.hue(r.author)}" title="${esc(r.author)}">${esc(Format.initials(r.author))}</span>` : "";
			return `<div class="qrRow">
				<div class="qrRowVerdict">${verdict}</div>
				<div class="qrRowMain">
					<div class="qrRowTitle"><span class="qrRowCode">${esc(r.code)}</span>${esc(r.title || r.ref)}</div>
					<div class="qrRowMeta">${kindIcon} ${esc(r.kind === "pr" ? "#" + r.ref : Format.short(r.ref.split("...")[0]) + (r.ref.includes("...") ? " … " + Format.short(r.ref.split("...")[1]) : ""))}${r.branch ? ` · <span class="qdMono">${esc(r.branch)}</span>` : ""} · ${esc(this.providerLabel(r.provider))}</div>
				</div>
				<div class="qrRowCounts">${counts}</div>
				<div class="qrRowWho">${who}<span>${esc(Format.ago(r.finishedAt || r.createdAt))}</span></div>
			</div>`;
		},

		onOpenReview(e) {
			const r = e.getParameter("listItem").getBindingContext("view").getObject();
			this.getRouter().navTo("review", { id: this._id, rid: r.ID });
		},

		_pollIfRunning() {
			const running = this.viewModel()
				.getProperty("/reviews")
				.some((r) => r.status === "running");
			if (!running) return this._stopPolling();
			if (this._timer) return;
			this._timer = setInterval(async () => {
				try {
					const reviews = await this.getApi().reviews(this._id);
					this.viewModel().setProperty("/reviews", reviews);
					if (!reviews.some((r) => r.status === "running")) {
						this._stopPolling();
						this.getOwnerComponent().refresh();
					}
				} catch (e) {
					this._stopPolling();
				}
			}, POLL_MS);
		},

		_stopPolling() {
			if (this._timer) clearInterval(this._timer);
			this._timer = null;
		},

		onExit() {
			this._stopPolling();
		}
	});
});
