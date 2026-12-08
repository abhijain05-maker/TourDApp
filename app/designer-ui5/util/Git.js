sap.ui.define(
	["sap/ui/base/Object", "sap/ui/core/Fragment", "sap/ui/model/json/JSONModel", "sap/m/MessageBox"],
	function (BaseObject, Fragment, JSONModel, MessageBox) {
		"use strict";

		// Git from any page of a project: commit and push, change or create a branch, pull, pull request, history.
		// The server does the work (srv/lib/service/git-sync.js); long steps run there in the background and are polled.
		// Use: new Git(controller, () => projectID, onDone).push({ message, paths })
		const BASE = "/odata/v4/review/";
		const BADGE = { added: "A", modified: "M", deleted: "D" };

		async function call(path, body) {
			const res = await fetch(BASE + path, {
				method: body ? "POST" : "GET",
				headers: Object.assign({ Accept: "application/json" }, body ? { "Content-Type": "application/json" } : {}),
				body: body ? JSON.stringify(body) : undefined,
				credentials: "same-origin"
			});
			const data = await res.json().catch(() => null);
			if (!res.ok) throw new Error((data && data.error && data.error.message) || res.statusText);
			return data && typeof data.value === "string" ? JSON.parse(data.value) : data && data.value;
		}

		const Git = BaseObject.extend("tourd.designer.util.Git", {
			/** @param {function} onDone called after something changed (files, branch) */
			constructor: function (controller, projectID, onDone) {
				BaseObject.call(this);
				this.controller = controller;
				this.projectID = projectID;
				this.onDone = onDone || (() => {});
				this._dialogs = {};
			},

			text(key, args) {
				return this.controller.text(key, args);
			},

			async _dialog(name, data) {
				if (!this._dialogs[name]) {
					this._dialogs[name] = await Fragment.load({ id: this.controller.getView().createId(name), name: "tourd.designer.fragment." + name, controller: this });
					this.controller.getView().addDependent(this._dialogs[name]);
				}
				const model = new JSONModel(data);
				model.setSizeLimit(5000);
				this._dialogs[name].setModel(model, "git");
				this._dialogs[name].open();
				return model;
			},

			onGitClose(e) {
				let c = e.getSource();
				while (c && !c.isA("sap.m.Dialog")) c = c.getParent();
				if (c) c.close();
			},

			onGitSettings(e) {
				this.onGitClose(e);
				window.location.hash = "#/p/" + this.projectID() + "/settings";
			},

			/** Waits for the pull, switch or push that runs on the server. */
			async wait(onText) {
				const pid = this.projectID();
				for (;;) {
					await new Promise((r) => setTimeout(r, 700));
					const job = await call(`gitJob(projectID=${pid})`);
					if (!job) throw new Error(this.text("gitJobGone"));
					if (job.status !== "running") return job;
					if (onText) onText(job.text);
				}
			},

			/** Files changed here and in Git: whose stay? Resolves to "mine", "git" or null. */
			_resolve(paths) {
				const mine = this.text("gitKeepMine");
				const theirs = this.text("gitTakeGit");
				return new Promise((resolve) =>
					MessageBox.warning(this.text("gitConflictText", [paths.slice(0, 12).join("\n") + (paths.length > 12 ? "\n…" : "")]), {
						title: this.text("gitConflictTitle"),
						actions: [mine, theirs, MessageBox.Action.CANCEL],
						emphasizedAction: mine,
						onClose: (a) => resolve(a === mine ? "mine" : a === theirs ? "git" : null)
					})
				);
			},

			/** Starts a pull or a switch, waits for it, and asks when both sides changed a file. Resolves to the job (null: cancelled). */
			async _bring(action, data, onText) {
				let conflicts;
				for (;;) {
					await call(action, Object.assign({ projectID: this.projectID() }, data, conflicts ? { conflicts } : {}));
					const job = await this.wait(onText);
					if (job.status === "ok") {
						this.controller.toast(job.text);
						this.onDone();
						return job;
					}
					if (!(job.conflicts || []).length) throw new Error(job.text);
					conflicts = await this._resolve(job.conflicts);
					if (!conflicts) {
						this.onDone();
						return null;
					}
				}
			},

			pull(keep, onText) {
				return this._bring("syncFiles", { keep: keep !== false }, onText);
			},

			// ------------------------------------------------------------ commit and push

			async push({ message = "", paths = null } = {}) {
				const m = await this._dialog("GitPushDialog", {
					loading: true, busy: false, error: "", progress: "",
					repo: "", branch: "", defaultBranch: "", canPush: true, pulled: true, behind: false,
					changes: [], conflicts: false, chosen: 0, message, mode: 0, newBranch: "", pr: true, branchPr: false,
					done: false, doneText: "", notes: [], commitUrl: "", pullUrl: "", pullText: ""
				});
				this.m = m;
				this._auto = ""; // the suggested message follows the chosen files until the user writes one
				try {
					const s = await call(`gitStatus(projectID=${this.projectID()})`);
					const only = paths && new Set(paths);
					m.setProperty("/repo", s.connection.name);
					m.setProperty("/branch", s.branch);
					m.setProperty("/defaultBranch", s.defaultBranch);
					m.setProperty("/canPush", s.canPush);
					m.setProperty("/pulled", s.pulled);
					m.setProperty("/behind", s.behind);
					m.setProperty("/newBranch", "quickdev/" + new Date().toISOString().slice(0, 16).replace("T", "-").replace(":", "")); // with the time: one push a day is not enough
					m.setProperty("/changes", s.changes.map((c) => Object.assign(c, { badge: BADGE[c.status], include: !c.conflict && (!only || only.has(c.path)) })));
					m.setProperty("/conflicts", s.changes.some((c) => c.conflict));
					this._count();
				} catch (e) {
					m.setProperty("/error", e.message);
				} finally {
					m.setProperty("/loading", false);
				}
			},

			_count() {
				const files = this.m.getProperty("/changes").filter((c) => c.include);
				this.m.setProperty("/chosen", files.length);
				if (this.m.getProperty("/message") !== this._auto || !files.length) return;
				const verb = { added: "Add", deleted: "Remove" }[files.every((f) => f.status === files[0].status) ? files[0].status : ""] || "Update";
				this._auto = `${verb} ${files.length === 1 ? files[0].path.split("/").pop() : files.length + " files"}`;
				this.m.setProperty("/message", this._auto);
			},

			onGitToggle() {
				this._count();
			},

			onGitAll(e) {
				const on = e.getParameter("selected");
				const isNew = this.m.getProperty("/mode") === 1;
				this.m.setProperty("/changes", this.m.getProperty("/changes").map((c) => Object.assign({}, c, { include: on && (isNew || !c.conflict) })));
				this._count();
			},

			/** A file that Git changed too goes to a new branch only. */
			onGitMode() {
				if (this.m.getProperty("/mode") === 0) this.m.setProperty("/changes", this.m.getProperty("/changes").map((c) => Object.assign({}, c, { include: c.include && !c.conflict })));
				this._count();
			},

			async onGitPush() {
				const m = this.m;
				const d = m.getData();
				const isNew = d.mode === 1;
				m.setProperty("/busy", true);
				m.setProperty("/error", "");
				try {
					await call("pushChanges", {
						projectID: this.projectID(),
						message: d.message,
						paths: d.changes.filter((c) => c.include).map((c) => c.path),
						newBranch: isNew ? d.newBranch : null,
						pullRequest: isNew && d.pr
					});
					const job = await this.wait((t) => m.setProperty("/progress", t));
					if (job.status !== "ok") throw new Error(job.text);
					const r = job.result;
					m.setProperty("/doneText", this.text("gitPushed", [r.files, r.branch, r.sha.slice(0, 7)]));
					m.setProperty("/commitUrl", r.url || "");
					m.setProperty("/pullUrl", (r.pull && r.pull.url) || "");
					m.setProperty("/pullText", r.pull ? this.text("gitOpenPull", [r.pull.number]) : "");
					m.setProperty("/notes", (r.notes || []).map((text) => ({ text })));
					m.setProperty("/done", true);
					this.onDone();
				} catch (e) {
					m.setProperty("/error", e.message);
				} finally {
					m.setProperty("/busy", false);
					m.setProperty("/progress", "");
				}
			},

			// ------------------------------------------------------------ branches

			async branches() {
				const m = await this._dialog("GitBranchDialog", { loading: true, busy: false, error: "", progress: "", all: [], shown: [], query: "", name: "", current: "", canPush: false });
				this.b = m;
				try {
					const pid = this.projectID();
					const [list, info] = await Promise.all([call(`branches(projectID=${pid})`), call(`projectInfo(projectID=${pid})`)]);
					const c = info.connection;
					m.setProperty("/current", c.branch);
					m.setProperty("/canPush", c.access === "token");
					const all = list.map((b) => ({ name: b.name, current: b.name === c.branch, isDefault: b.name === c.defaultBranch }));
					all.sort((x, y) => y.current - x.current || y.isDefault - x.isDefault || (x.name < y.name ? -1 : 1));
					m.setProperty("/all", all);
					m.setProperty("/shown", all);
				} catch (e) {
					m.setProperty("/error", e.message);
				} finally {
					m.setProperty("/loading", false);
				}
			},

			onGitBranchSearch(e) {
				const q = (e.getParameter("newValue") || "").toLowerCase();
				this.b.setProperty("/shown", this.b.getProperty("/all").filter((x) => x.name.toLowerCase().includes(q)));
			},

			async _branchStep(e, work) {
				const dialog = this._dialogs.GitBranchDialog;
				this.b.setProperty("/busy", true);
				this.b.setProperty("/error", "");
				try {
					await work();
					dialog.close();
				} catch (err) {
					this.b.setProperty("/error", err.message);
				} finally {
					this.b.setProperty("/busy", false);
					this.b.setProperty("/progress", "");
				}
			},

			onGitSwitch(e) {
				const b = e.getSource().getBindingContext("git").getObject();
				if (b.current || this.b.getProperty("/busy")) return;
				return this._branchStep(e, () => this._bring("switchBranch", { branch: b.name }, (t) => this.b.setProperty("/progress", t)));
			},

			onGitCreateBranch(e) {
				return this._branchStep(e, async () => {
					const c = await call("createBranch", { projectID: this.projectID(), name: this.b.getProperty("/name") });
					this.controller.toast(this.text("gitBranchCreated", [c.branch]));
					this.onDone();
				});
			},

			// ------------------------------------------------------------ pull request and history

			async pullRequest() {
				const m = await this._dialog("GitPullDialog", { loading: true, busy: false, error: "", source: "", target: "", targets: [], title: "", description: "", url: "", doneText: "" });
				this.p = m;
				try {
					const pid = this.projectID();
					const [list, info] = await Promise.all([call(`branches(projectID=${pid})`), call(`projectInfo(projectID=${pid})`)]);
					const c = info.connection;
					m.setProperty("/source", c.branch);
					m.setProperty("/targets", list.filter((b) => b.name !== c.branch));
					m.setProperty("/target", c.branch === c.defaultBranch ? "" : c.defaultBranch);
					if (c.branch === c.defaultBranch) m.setProperty("/error", this.text("gitPullSame", [c.branch]));
				} catch (e) {
					m.setProperty("/error", e.message);
				} finally {
					m.setProperty("/loading", false);
				}
			},

			async onGitCreatePull() {
				const m = this.p;
				m.setProperty("/busy", true);
				m.setProperty("/error", "");
				try {
					const r = await call("createPullRequest", { projectID: this.projectID(), title: m.getProperty("/title"), description: m.getProperty("/description"), target: m.getProperty("/target") });
					m.setProperty("/doneText", this.text("gitPullCreated", [r.number, r.source, r.target]));
					m.setProperty("/url", r.url || "");
				} catch (e) {
					m.setProperty("/error", e.message);
				} finally {
					m.setProperty("/busy", false);
				}
			},

			async history(branch) {
				const m = await this._dialog("GitHistoryDialog", { loading: true, error: "", title: this.text("gitHistoryTitle", [branch || ""]), commits: [] });
				try {
					const rows = await call(`commits(projectID=${this.projectID()},branch='${encodeURIComponent(String(branch || "").replace(/'/g, "''"))}')`);
					m.setProperty("/commits", rows.map((c) => ({ short: c.short, message: c.message, url: c.url || "", meta: [c.author, c.date ? new Date(c.date).toLocaleString() : ""].filter(Boolean).join(" · ") })));
				} catch (e) {
					m.setProperty("/error", e.message);
				} finally {
					m.setProperty("/loading", false);
				}
			}
		});
		Git.call = call;
		return Git;
	}
);
