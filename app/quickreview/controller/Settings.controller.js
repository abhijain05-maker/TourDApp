sap.ui.define(["quickreview/controller/BaseController", "quickreview/util/Format", "quickreview/util/Icons"], function (BaseController, Format, Icons) {
	"use strict";

	const esc = Format.escape;

	return BaseController.extend("quickreview.controller.Settings", {
		onInit() {
			this.initViewModel({
				project: null,
				edit: { name: "", description: "" },
				projectBusy: false,
				connection: null,
				editing: false,
				busy: false,
				syncing: false,
				error: "",
				form: { provider: "github", url: "", token: "", access: "public", branch: "", folder: "" },
				branches: [],
				checkText: "",
				s: { gate: {} },
				skipText: "",
				skipHelp: "",
				repoHtml: ""
			});
			this.getRouter().getRoute("settings").attachPatternMatched(async (e) => {
				this._pid = e.getParameter("arguments").id;
				await this.projectFromRoute(this._pid);
				await this._load();
			}, this);
			this.getRouter().attachRouteMatched((e) => {
				if (e.getParameter("name") !== "settings") this._stopPoll();
			});
		},

		_stopPoll() {
			clearTimeout(this._poll);
			this._poll = null;
		},

		/** The Refresh button of QuickDev. Changes that are not saved stay. */
		async refreshPage() {
			const { edit, project, connection: c, form, editing, s, skipText } = this.viewModel().getData();
			const typed =
				editing ||
				(project && (edit.name.trim() !== project.name || edit.description.trim() !== (project.description || ""))) ||
				(c ? JSON.stringify(s) !== JSON.stringify(c.settings) || skipText !== (c.settings.skip || []).join("\n") : !!(form.url || form.token));
			if (typed) return "unsaved";
			await this._load();
		},

		async _load() {
			const vm = this.viewModel();
			await this.attempt(async () => {
				const info = await this.getApi().projectInfo(this._pid);
				vm.setProperty("/project", info.project);
				vm.setProperty("/edit", { name: info.project.name, description: info.project.description || "" });
				this._setConnection(info.connection);
			});
		},

		_setConnection(c) {
			const vm = this.viewModel();
			vm.setProperty("/connection", c);
			vm.setProperty("/editing", false);
			vm.setProperty("/checkText", "");
			vm.setProperty("/form", { provider: c ? c.provider : "github", url: c ? c.url : "", token: "", access: c ? c.access : "public", branch: c && c.branch !== c.defaultBranch ? c.branch || "" : "", folder: c ? c.folder || "" : "" });
			vm.setProperty("/syncing", !!(c && c.sync && c.sync.status === "running"));
			if (c && c.sync && c.sync.status === "running") this._watchSync();
			const meta = this.appModel().getProperty("/meta") || { defaultSkip: [] };
			vm.setProperty("/skipHelp", this.text("skipHelp", [(meta.defaultSkip || []).slice(0, 6).join(", ")]));
			if (!c) return;
			vm.setProperty("/s", JSON.parse(JSON.stringify(c.settings)));
			vm.setProperty("/skipText", (c.settings.skip || []).join("\n"));
			const row = (k, v) => `<div class="qrKV"><span>${esc(k)}</span><span>${v}</span></div>`;
			const s = c.sync;
			const files = !s
				? `<span class="qdFaint">${esc(this.text("filesNever"))}</span>`
				: s.status === "running"
					? `<span class="qdChip qdChip-running qdChipDot">${esc(this.text("pulling"))}</span> <span class="qdFaint">${esc(s.text || "")}</span>`
					: s.status === "failed"
						? `<span class="qdChip qdChip-fail qdChipDot">${esc(this.text("filesFailed"))}</span> ${esc(s.text || "")}`
						: `${esc(s.text || "")}${s.sha ? ` · <span class="qdMono">${esc(s.sha.slice(0, 7))}</span>` : ""}${s.at ? ` · ${esc(Format.ago(s.at))}` : ""}`;
			vm.setProperty(
				"/repoHtml",
				`<div class="qrRepoCard">
					<div class="qrRepoCardHead">${Icons.html(c.provider === "azure" ? "cloud" : "source-code", "qrCardIcon qrRepoCardIcon")}<div><div class="qrRepoName">${esc(c.name)}</div><a href="${esc(c.webUrl)}" target="_blank" rel="noopener" class="qrMetaLink">${esc(c.webUrl)}</a></div>
					<span class="qdChip ${c.status === "ok" ? "qdChip-ok" : "qdChip-fail"} qdChipDot">${esc(c.status === "ok" ? this.text("connected") : this.text("connectionProblem"))}</span></div>
					${row(this.text("provider"), esc(c.providerLabel))}
					${row(this.text("repoAccess"), c.access === "public" ? esc(this.text("accessPublic")) : `${esc(this.text("accessPrivate"))} · <span class="qdMono">•••• ${esc(c.tokenHint || "")}</span>`)}
					${row(this.text("repoBranch"), `<span class="qdMono">${esc(c.branch || c.defaultBranch || "—")}</span>`)}
					${row(this.text("repoFolder"), c.folder ? `<span class="qdMono">${esc(c.folder)}</span>` : esc(this.text("repoFolderHint").split(" (")[0]))}
					${row(this.text("filesFromGit"), files)}
					${row(this.text("lastChecked"), esc(c.checkedAt ? Format.ago(c.checkedAt) : "—") + (c.statusText ? ` · ${esc(c.statusText)}` : ""))}
				</div>`
			);
		},

		async onTest() {
			const c = await this.attempt(() => this.getApi().testConnection(this._pid), "/busy");
			if (c) {
				this._setConnection(c);
				this.toast(c.status === "ok" ? this.text("testOk") : c.statusText);
			}
		},

		onEditConnection() {
			this.viewModel().setProperty("/editing", true);
		},

		/** Tests the address (and token) without saving; lists the branches to choose from. */
		async onCheck() {
			const vm = this.viewModel();
			const f = vm.getProperty("/form");
			const c = vm.getProperty("/connection");
			// a stored token is not sent back to the browser: checking with it means saving
			if (f.access === "token" && !f.token && c && c.tokenHint) return this.onSaveConnection();
			const r = await this.attempt(() => this.getApi().checkRepository(f.url.trim(), f.provider, f.access, f.token.trim()), "/busy");
			if (!r) return;
			vm.setProperty("/branches", r.branches || []);
			vm.setProperty("/checkText", this.text("repoChecked", [r.name, r.private ? this.text("repoPrivate") : this.text("repoPublic"), r.defaultBranch || "—"]));
		},

		/** Pulls the files of the branch in the background, then follows its state. */
		async onPull() {
			const c = this.viewModel().getProperty("/connection");
			if (!c) return;
			if (c.sync && !(await this.confirm(this.text("pullFilesConfirm", [c.name, c.branch || c.defaultBranch]), this.text("pullFiles"), this.text("pullFiles")))) return;
			const fresh = await this.attempt(() => this.getApi().syncFiles(this._pid));
			if (fresh) this._setConnection(fresh);
		},

		_watchSync() {
			if (this._poll) return;
			const tick = async () => {
				this._poll = null;
				let info;
				try {
					info = await this.getApi().projectInfo(this._pid);
				} catch (e) {
					return;
				}
				const c = info.connection;
				if (c && c.sync && c.sync.status === "running") {
					this._poll = setTimeout(tick, 1500);
					return;
				}
				this._setConnection(c);
				if (c && c.sync) this.toast(c.sync.status === "ok" ? c.sync.text : this.text("filesFailed"));
				this._refreshShell();
			};
			this._poll = setTimeout(tick, 1500);
		},

		onCancelEdit() {
			this._setConnection(this.viewModel().getProperty("/connection"));
		},

		async onSaveConnection() {
			const vm = this.viewModel();
			const f = vm.getProperty("/form");
			const before = vm.getProperty("/connection");
			const c = await this.attempt(() => this.getApi().saveConnection(this._pid, f.url.trim(), f.provider, { access: f.access, token: f.token.trim(), branch: f.branch.trim(), folder: f.folder.trim() }), "/busy");
			if (!c) return;
			this._setConnection(c);
			this.toast(this.text("connectedToast", [c.name]));
			this.getOwnerComponent().refresh();
			// the files come from the repository: pull them when there are none from it yet, or where they come from changed
			const moved = !before || before.url !== c.url || before.branch !== c.branch || (before.folder || "") !== (c.folder || "");
			if (!c.sync || moved) {
				const fresh = await this.attempt(() => this.getApi().syncFiles(this._pid));
				if (fresh) this._setConnection(fresh);
			}
		},

		async onDisconnect() {
			if (!(await this.confirm(this.text("disconnectConfirm"), this.text("disconnect"), this.text("disconnect")))) return;
			await this.attempt(() => this.getApi().deleteConnection(this._pid));
			this._setConnection(null);
			this.getOwnerComponent().refresh();
		},

		async onSaveSettings() {
			const vm = this.viewModel();
			const s = vm.getProperty("/s");
			const c = await this.attempt(() =>
				this.getApi().saveSettings(this._pid, { skip: vm.getProperty("/skipText"), general: s.general, gate: s.gate, minConfidence: s.minConfidence, maxFiles: s.maxFiles })
			);
			if (c) {
				this._setConnection(c);
				this.toast(this.text("settingsSaved"));
			}
		},

		/** The shell of QuickDev (header, menu, home) shows the project's name: it reloads after a change. */
		_refreshShell() {
			const data = this.getOwnerComponent().getComponentData() || {};
			if (data.shell) data.shell.refresh();
		},

		async onSaveProject() {
			const vm = this.viewModel();
			const e = vm.getProperty("/edit");
			const saved = await this.attempt(() => this.getApi().updateProject(this._pid, { name: e.name.trim(), description: e.description.trim() || null }), "/projectBusy");
			if (saved === undefined && vm.getProperty("/error")) return;
			vm.setProperty("/project", { ...vm.getProperty("/project"), name: e.name.trim(), description: e.description.trim() });
			this.toast(this.text("projectSaved"));
			this.getOwnerComponent().refresh();
			this._refreshShell();
		},

		async onDeleteProject() {
			const p = this.viewModel().getProperty("/project");
			if (!(await this.confirm(this.text("deleteProjectConfirm", [p.name]), this.text("deleteProject"), this.text("delete")))) return;
			if ((await this.attempt(() => this.getApi().deleteProject(this._pid))) === undefined && this.viewModel().getProperty("/error")) return;
			this.setProject(null);
			await this.getOwnerComponent().refresh();
			this._refreshShell();
			this.getRouter().navTo("home");
		}
	});
});
