sap.ui.define(
	["tourd/designer/controller/BaseController", "tourd/designer/util/PlanDialog", "sap/ui/model/json/JSONModel", "sap/ui/model/Sorter", "tourd/designer/util/Ai", "sap/ui/Device"],
	function (BaseController, PlanDialog, JSONModel, Sorter, Ai, Device) {
		"use strict";

		const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
		const slug = (s) => String(s || "runbook").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "runbook";

		// The runbook of one plan: the tasks by phase with their owners and times, a timeline, and the log. The plan, tasks and
		// numbers come from the component's "cutover" model (util/Cutover.js); this controller filters them and saves edits.
		return BaseController.extend(
			"tourd.designer.controller.tab.Runbook",
			Object.assign({}, PlanDialog, {
				onInit() {
					this.initViewModel({ phone: Device.resize.width <= 600, view: "tasks", query: "", phase: "all", status: "all", shown: [], phaseChoices: [], statusChoices: [], countText: "", hasSel: false, selID: "", sel: null, depChoices: [], timelineHtml: "", decisionNote: "", drafting: false, error: "", retro: { aiAvailable: false, providers: [], provider: "", useAi: false, busy: false } });
					this.store = this.getOwnerComponent().cutover;
					// on a phone a task opens instead of the list (the detail has no room beside it)
					this._onResize = () => this.viewModel().setProperty("/phone", Device.resize.width <= 600);
					Device.resize.attachHandler(this._onResize);
					// the tasks change as a whole (a reload); every edit reloads them, so this sees every change
					this._tasks = this.store.model.bindProperty("/tasks");
					this._tasks.attachChange(() => this._apply());
					this._plan = this.store.model.bindProperty("/plan");
					this._plan.attachChange(() => this._onPlan());
					this.getView().getModel("view").attachPropertyChange((e) => {
						if (e.getParameter("path") === "/view") this._timeline();
					});
					// the AI reading of the retrospective is offered when the server has a provider set up
					Ai.configured(this.getApi()).then((list) => {
						const retro = this.viewModel().getProperty("/retro");
						this.viewModel().setProperty("/retro", Object.assign({}, retro, { aiAvailable: list.length > 0, providers: list, provider: list[0] ? list[0].id : "" }));
					});
					this.store
						.open(this.appModel().getProperty("/project").ID)
						.then(() => this.store.ensurePlan())
						.then(() => {
							this._apply();
							this._onPlan();
						});
				},

				onExit() {
					Device.resize.detachHandler(this._onResize);
					this._tasks.destroy();
					this._plan.destroy();
				},

				// ---- the plan ----

				_onPlan() {
					const plan = this.store.model.getProperty("/plan");
					this.viewModel().setProperty("/decisionNote", plan ? plan.decisionNote : "");
					this._timeline();
				},

				_planID() {
					return this.store.model.getProperty("/planId");
				},

				async onPlanChange(e) {
					this.onCloseDetail();
					await this.attempt(() => this.store.selectPlan(e.getParameter("selectedItem").getKey()));
				},

				onPlans() {
					this.getRouter().navTo("project", { id: this.appModel().getProperty("/project").ID, "?query": { tab: "cutover" } }, true);
				},

				onChecklist() {
					this.getRouter().navTo("project", { id: this.appModel().getProperty("/project").ID, "?query": { tab: "checklist" } }, true);
				},

				onEditPlan() {
					return this.openPlanDialog("edit", this.store.model.getProperty("/plan"));
				},

				onStartPlan() {
					return this.attempt(() => this.store.setPlanStatus(this._planID(), "running"));
				},

				async onFinishPlan() {
					const open = this.store.model.getProperty("/tasks").filter((t) => !t.offPlan && t.status !== "done" && t.status !== "skipped").length;
					if (open && !(await this.confirm(this.text("coFinishOpenText", [open]), this.text("coFinishPlan"), this.text("coFinishAnyway")))) return;
					await this.attempt(() => this.store.setPlanStatus(this._planID(), "done"));
				},

				onReopenPlan() {
					return this.attempt(() => this.store.setPlanStatus(this._planID(), "running"));
				},

				async onDraft() {
					const result = await this.attempt(() => this.store.draft(this._planID()), "/drafting");
					if (!result) return;
					this.toast(result.added || result.updated || result.stale ? this.text("coDrafted", [result.added, result.updated, result.stale]) : this.text("coDraftNothing"));
				},

				async onDecide(e) {
					const button = e.getSource();
					const decision = button.data("decision");
					button.setPressed(true);
					const plan = this.store.model.getProperty("/plan");
					if (plan.decision === decision) return;
					await this.attempt(() => this.store.decide(plan.ID, decision, this.viewModel().getProperty("/decisionNote")));
				},

				async onDecisionNote() {
					const plan = this.store.model.getProperty("/plan");
					if (plan && plan.decision) await this.attempt(() => this.store.decide(plan.ID, plan.decision, this.viewModel().getProperty("/decisionNote")));
				},

				onClearDecision() {
					return this.attempt(() => this.store.decide(this._planID(), "", ""));
				},

				// ---- the retrospective ----

				async onRetro() {
					const m = this.viewModel();
					const r = m.getProperty("/retro");
					const provider = r.aiAvailable && r.useAi ? r.provider : "";
					const out = await this.attempt(() => this.store.runRetro(this._planID(), provider), "/retro/busy");
					if (out) this.toast(this.text(out.hasAi ? "coRetroDoneAi" : "coRetroDone"));
				},

				/** The next rehearsal: a copy of this plan with the times the tasks really took. */
				onRetroNext() {
					return this.openPlanDialog("new", this.store.model.getProperty("/plan"), true);
				},

				// ---- export ----

				_download(name, mime, content) {
					const url = URL.createObjectURL(new Blob([content], { type: mime }));
					const a = document.createElement("a");
					a.href = url;
					a.download = name;
					document.body.appendChild(a);
					a.click();
					a.remove();
					setTimeout(() => URL.revokeObjectURL(url), 1000);
				},

				onExportCsv() {
					const plan = this.store.model.getProperty("/plan");
					this._download(slug(plan.name) + ".csv", "text/csv;charset=utf-8", this.store.toCsv());
				},

				onExportMarkdown() {
					const plan = this.store.model.getProperty("/plan");
					this._download(slug(plan.name) + ".md", "text/markdown;charset=utf-8", this.store.toMarkdown());
				},

				// ---- filtering ----

				_apply() {
					const model = this.viewModel();
					const f = model.getData();
					const all = this.store.model.getProperty("/tasks") || [];
					const meta = this.store.model.getProperty("/meta");
					const q = (f.query || "").trim().toLowerCase();
					const shown = all.filter((t) => (f.phase === "all" || t.phase === f.phase) && (f.status === "all" || t.status === f.status) && (!q || t.search.includes(q)));
					model.setProperty("/phaseChoices", [{ key: "all", text: this.text("coAnyPhase") }].concat(meta.phases.map((p) => ({ key: p.id, text: p.label }))));
					model.setProperty("/statusChoices", [{ key: "all", text: this.text("coAnyStatus") }].concat(meta.statuses.map((s) => ({ key: s.id, text: s.label }))));
					model.setProperty("/shown", shown);
					model.setProperty("/countText", this.text("coShowing", [shown.length, all.length]));
					const list = this.byId("rbTasks");
					const binding = list && list.getBinding("items");
					// one group per phase, in the order of the runbook
					if (binding) binding.sort([new Sorter("phaseOrder", false, (ctx) => ({ key: ctx.getProperty("phaseOrder"), text: ctx.getProperty("phaseLabel") })), new Sorter("seq", false)]);
					if (f.selID) {
						const still = all.find((t) => t.ID === f.selID);
						if (still) this._showSel(still);
						else this.onCloseDetail();
					}
					this._timeline();
				},

				onFilter() {
					this._apply();
				},

				// ---- the open task ----

				_showSel(task) {
					const model = this.viewModel();
					const all = this.store.model.getProperty("/tasks") || [];
					const times = [task.startedText && this.text("coStartedAt", [task.startedText]), task.finishedText && this.text("coFinishedAt", [task.finishedText]), task.actualText && this.text("coTook", [task.actualText, task.durationText])].filter(Boolean);
					const changed = model.getProperty("/selID") !== task.ID;
					model.setProperty("/sel", Object.assign({}, task, { deps: task.deps.slice(), timesText: times.join(" · ") }));
					model.setProperty("/selID", task.ID);
					model.setProperty("/hasSel", true);
					// a phone shows the task where the list was: bring it to the top of the screen
					if (changed && model.getProperty("/phone"))
						setTimeout(() => {
							const d = this.byId("rbDetail") && this.byId("rbDetail").getDomRef();
							if (d) d.scrollIntoView({ block: "start" });
						}, 60);
					model.setProperty("/depChoices", all.filter((t) => t.ID !== task.ID && !t.offPlan).map((t) => ({ key: t.ID, text: "#" + t.number + " " + t.title })));
				},

				onSelect(e) {
					this._showSel(e.getSource().getBindingContext("view").getObject());
				},

				onCloseDetail() {
					const model = this.viewModel();
					model.setProperty("/hasSel", false);
					model.setProperty("/selID", "");
					model.setProperty("/sel", null);
				},

				_save(patch) {
					const sel = this.viewModel().getProperty("/sel");
					return sel ? this.attempt(() => this.store.updateTask(sel.ID, patch)) : undefined;
				},

				onQuick(e) {
					const task = e.getSource().getBindingContext("view").getObject();
					const status = e.getSource().data("status");
					return this.attempt(() => this.store.updateTask(task.ID, { status: task.status === status ? "planned" : status }));
				},

				onStatus(e) {
					const button = e.getSource();
					const status = button.getBindingContext("cutover").getObject().id;
					const sel = this.viewModel().getProperty("/sel");
					// a pressed button stays pressed: the status is one of the five, not a switch
					button.setPressed(true);
					if (sel && sel.status !== status) return this._save({ status });
				},

				onSaveTitle() {
					const sel = this.viewModel().getProperty("/sel");
					if (!sel.title.trim()) {
						const task = this.store.model.getProperty("/tasks").find((t) => t.ID === sel.ID);
						this.viewModel().setProperty("/sel/title", task ? task.title : "");
						return;
					}
					return this._save({ title: sel.title });
				},

				onSavePhase() {
					return this._save({ phase: this.viewModel().getProperty("/sel/phase") });
				},

				onSaveOwner() {
					return this._save({ owner: this.viewModel().getProperty("/sel/owner") || "" });
				},

				onSaveMinutes() {
					return this._save({ plannedMinutes: Math.max(0, Math.round(Number(this.viewModel().getProperty("/sel/plannedMinutes")) || 0)) });
				},

				onSaveDetail() {
					return this._save({ detail: this.viewModel().getProperty("/sel/detail") || "" });
				},

				onSaveRollback() {
					return this._save({ rollback: this.viewModel().getProperty("/sel/rollback") || "" });
				},

				onSaveNote() {
					return this._save({ note: this.viewModel().getProperty("/sel/note") || "" });
				},

				onAfterPrevious(e) {
					// "after the previous task" is the default; off means "when these tasks are done", and none means at the start
					return this._save({ dependsOn: e.getParameter("selected") ? "default" : "[]" });
				},

				onSaveDeps(e) {
					return this._save({ dependsOn: JSON.stringify(e.getSource().getSelectedKeys()) });
				},

				async onMove(e) {
					const sel = this.viewModel().getProperty("/sel");
					if (!sel) return;
					await this.attempt(() => this.store.moveTask(sel.ID, Number(e.getSource().data("delta"))));
				},

				async onDeleteTask() {
					const sel = this.viewModel().getProperty("/sel");
					if (!sel || !(await this.confirm(this.text("coDeleteTaskText", [sel.title]), this.text("coDeleteTask"), this.text("delete")))) return;
					this.onCloseDetail();
					await this.attempt(() => this.store.deleteTask(sel.ID));
				},

				// ---- a task added by hand ----

				async onAddTask() {
					const dialog = await this.dialog("CutoverTaskDialog");
					const meta = this.store.model.getProperty("/meta");
					const sel = this.viewModel().getProperty("/sel");
					dialog.setModel(new JSONModel({ phases: meta.phases, phase: sel ? sel.phase : "execute", title: "", busy: false, error: "" }), "task");
					dialog.open();
				},

				onAddTaskCancel() {
					this.byId("coTaskDialog").close();
				},

				async onAddTaskConfirm() {
					const dialog = this.byId("coTaskDialog");
					const m = dialog.getModel("task");
					m.setProperty("/busy", true);
					try {
						const row = await this.store.addTask(this._planID(), m.getProperty("/phase"), m.getProperty("/title").trim());
						dialog.close();
						this.viewModel().setProperty("/view", "tasks");
						const task = this.store.model.getProperty("/tasks").find((t) => t.ID === row.ID);
						if (task) this._showSel(task);
					} catch (e) {
						m.setProperty("/error", this.errorMessage(e));
					} finally {
						m.setProperty("/busy", false);
					}
				},

				// ---- the timeline ----

				/** Bars on a time line, one row per task: made as HTML (escaped), because a Gantt is not a standard control. */
				_timeline() {
					const view = this.viewModel();
					if (view.getProperty("/view") !== "timeline") return;
					const plan = this.store.model.getProperty("/plan");
					const tasks = (this.store.model.getProperty("/tasks") || []).filter((t) => t.startMin != null);
					if (!plan || !tasks.length || !plan.totalMinutes) {
						view.setProperty("/timelineHtml", '<div class="tourdTlEmpty">' + esc(this.text("coTimelineEmpty")) + "</div>");
						return;
					}
					const total = plan.totalMinutes;
					const start = plan.plannedStart ? new Date(plan.plannedStart).getTime() : null;
					const label = (min) => (start != null ? new Date(start + min * 60000).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "T+" + Math.floor(min / 60) + ":" + String(Math.round(min % 60)).padStart(2, "0"));
					const ticks = [0, 0.25, 0.5, 0.75, 1].map((p, i) => '<span class="tourdTlTick' + (i === 4 ? " tourdTlTickEnd" : "") + '" style="left:' + p * 100 + '%">' + esc(label(Math.round(total * p))) + "</span>").join("");
					const rows = [];
					let phase = "";
					for (const t of tasks) {
						if (t.phase !== phase) {
							phase = t.phase;
							rows.push('<div class="tourdTlPhase">' + esc(t.phaseLabel) + "</div>");
						}
						const left = (t.startMin / total) * 100;
						const width = Math.max(0.6, ((t.endMin - t.startMin) / total) * 100);
						const tip = t.number + ". " + t.title + " (" + t.durationText + (t.owner ? ", " + t.owner : "") + ")";
						rows.push(
							'<div class="tourdTlRow" data-status="' + esc(t.status) + '" data-critical="' + (t.critical ? "true" : "false") + '">' +
								'<div class="tourdTlLabel" title="' + esc(tip) + '">' + esc(t.number + ". " + t.title) + "</div>" +
								'<div class="tourdTlTrack"><div class="tourdTlBar" style="left:' + left.toFixed(2) + "%;width:" + width.toFixed(2) + '%" title="' + esc(tip) + '"></div></div>' +
								"</div>"
						);
					}
					view.setProperty("/timelineHtml", '<div class="tourdTl"><div class="tourdTlRow tourdTlAxisRow"><div class="tourdTlLabel"></div><div class="tourdTlTrack tourdTlAxis">' + ticks + "</div></div>" + rows.join("") + "</div>");
				}
			})
		);
	}
);
