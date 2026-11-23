sap.ui.define(
	["tourd/designer/controller/BaseController", "tourd/designer/util/PlanDialog", "tourd/designer/util/Files", "tourd/designer/util/Ai", "sap/ui/model/json/JSONModel"],
	function (BaseController, PlanDialog, Files, Ai, JSONModel) {
		"use strict";

		const FIELDS = ["task", "phase", "owner", "minutes", "start", "end", "depends", "detail", "rollback", "note", "no"];
		const MAX_BYTES = 8 * 1024 * 1024;
		const SHOWN = 10;

		/** 0 -> A, 26 -> AA: the name of a column in a spreadsheet. */
		const letters = (i) => {
			let n = i + 1;
			let s = "";
			while (n > 0) {
				s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
				n = Math.floor((n - 1) / 26);
			}
			return s;
		};

		const duration = (m) => {
			const n = Math.max(0, Math.round(m || 0));
			return n < 60 ? n + " min" : Math.floor(n / 60) + " h" + (n % 60 ? " " + (n % 60) + " min" : "");
		};

		// The plans of a project: rehearsals, test landscapes, production. A plan opens in the Runbook tab; "copy" makes the next
		// rehearsal from the last; "import" makes a plan from a spreadsheet runbook. The data is the component's "cutover" model.
		return BaseController.extend(
			"tourd.designer.controller.tab.CutoverPlans",
			Object.assign({}, PlanDialog, {
				onInit() {
					this.initViewModel({ error: "" });
					this.store = this.getOwnerComponent().cutover;
					this.store.open(this.appModel().getProperty("/project").ID);
				},

				_planOf(e) {
					return e.getSource().getBindingContext("cutover").getObject();
				},

				_runbook() {
					this.getRouter().navTo("project", { id: this.appModel().getProperty("/project").ID, "?query": { tab: "runbook" } }, true);
				},

				async onOpenPlan(e) {
					await this.attempt(() => this.store.selectPlan(this._planOf(e).ID));
					this._runbook();
				},

				onCopyPlan(e) {
					return this.openPlanDialog("new", this._planOf(e), true);
				},

				async onDeletePlan(e) {
					const plan = this._planOf(e);
					if (!(await this.confirm(this.text("coDeletePlanText", [plan.name]), this.text("coDeletePlan"), this.text("delete")))) return;
					await this.attempt(() => this.store.deletePlan(plan.ID));
				},

				onChecklist() {
					this.getRouter().navTo("project", { id: this.appModel().getProperty("/project").ID, "?query": { tab: "checklist" } }, true);
				},

				// ---- a runbook from a spreadsheet ----

				_imp() {
					return this.byId("coImportDialog").getModel("imp");
				},

				async onImport() {
					const dialog = await this.dialog("CutoverImportDialog");
					const providers = await Ai.configured(this.getApi());
					const types = this.store.model.getProperty("/meta/planTypes");
					this._impTasks = [];
					this._impEdited = false;
					dialog.setModel(
						new JSONModel({
							fileName: "",
							format: "",
							content: "",
							sheet: "",
							sheets: [],
							preview: null,
							fields: [],
							headerChoices: [],
							warnings: [],
							sample: [],
							count: 0,
							summaryText: "",
							moreText: "",
							aiAvailable: providers.length > 0,
							providers,
							provider: providers[0] ? providers[0].id : "",
							useAi: false,
							aiError: "",
							name: "",
							type: types[0] ? types[0].id : "rehearsal",
							types,
							landscape: "",
							start: null,
							busy: false,
							error: ""
						}),
						"imp"
					);
					dialog.open();
				},

				onImportCancel() {
					this.byId("coImportDialog").close();
				},

				async onImportChoose() {
					const m = this._imp();
					const file = await Files.pick(".xlsx,.csv");
					if (!file) return;
					m.setProperty("/error", "");
					const format = /\.xlsx$/i.test(file.name) ? "xlsx" : /\.(csv|txt)$/i.test(file.name) ? "csv" : "";
					if (!format) return m.setProperty("/error", this.text("coImpWrongType"));
					if (file.size > MAX_BYTES) return m.setProperty("/error", this.text("coImpTooBig"));
					m.setProperty("/fileName", file.name);
					m.setProperty("/format", format);
					m.setProperty("/content", format === "xlsx" ? await Files.base64(file) : await Files.text(file));
					m.setProperty("/sheet", "");
					m.setProperty("/preview", null);
					if (!m.getProperty("/name")) m.setProperty("/name", file.name.replace(/\.[^.]+$/, ""));
					this._impEdited = false;
					await this._preview();
				},

				/** The columns the person chose in the list, as the server wants them. */
				_chosenColumns() {
					const m = this._imp();
					const columns = {};
					for (const f of m.getProperty("/fields")) if (Number(f.key) >= 0) columns[f.field] = Number(f.key);
					return { headerRow: m.getProperty("/preview/headerRow"), columns };
				},

				async _preview() {
					const m = this._imp();
					const d = m.getData();
					m.setProperty("/busy", true);
					m.setProperty("/error", "");
					try {
						const p = await this.store.previewImport({
							format: d.format,
							content: d.content,
							sheet: d.sheet || undefined,
							mapping: this._impEdited ? JSON.stringify(this._chosenColumns()) : undefined,
							provider: d.aiAvailable && d.useAi ? d.provider : undefined
						});
						this._show(p);
					} catch (e) {
						m.setProperty("/error", this.errorMessage(e));
					} finally {
						m.setProperty("/busy", false);
					}
				},

				_show(p) {
					const m = this._imp();
					const meta = this.store.model.getProperty("/meta");
					const phases = new Map(meta.phases.map((x) => [x.id, x.label]));
					this._impTasks = p.tasks;
					m.setProperty("/preview", { headerRow: p.headerRow, detected: p.detected });
					m.setProperty("/sheets", p.sheets.map((name) => ({ name })));
					m.setProperty("/sheet", p.sheet);
					m.setProperty("/headerChoices", [{ key: "-1", text: this.text("coImpNone") }].concat(p.headers.map((h, i) => ({ key: String(i), text: letters(i) + ": " + (h || "…") }))));
					m.setProperty("/fields", FIELDS.map((f) => ({ field: f, label: this.text("coImpField" + f.charAt(0).toUpperCase() + f.slice(1)), key: String(p.columns[f] === undefined ? -1 : p.columns[f]) })));
					m.setProperty("/warnings", p.warnings.map((text) => ({ text })));
					m.setProperty("/aiError", p.aiError || "");
					m.setProperty("/count", p.tasks.length);
					const byPhase = meta.phases.filter((x) => p.totals.byPhase[x.id]).map((x) => x.label + " " + p.totals.byPhase[x.id]);
					m.setProperty("/summaryText", p.tasks.length ? this.text("coImpSummary", [p.totals.tasks, duration(p.totals.minutes), byPhase.join(" · ")]) : "");
					m.setProperty(
						"/sample",
						p.tasks.slice(0, SHOWN).map((t) => ({
							phaseLabel: phases.get(t.phase) || t.phase,
							from: t.phaseFrom,
							fromText: this.text("coImpFrom_" + t.phaseFrom),
							title: t.title,
							meta: [t.owner, t.minutes == null ? this.text("coImpNoMinutes") : duration(t.minutes), t.dependsOn && t.dependsOn.length ? this.text("coImpWaits", [t.dependsOn.map((d) => "#" + (d + 1)).join(", ")]) : ""].filter(Boolean).join(" · ")
						}))
					);
					m.setProperty("/moreText", p.tasks.length > SHOWN ? this.text("coImpMore", [p.tasks.length - SHOWN]) : "");
					if (p.suggestedStart && !m.getProperty("/start")) m.setProperty("/start", new Date(p.suggestedStart));
				},

				onImportSheet() {
					this._impEdited = false; // another sheet has other columns
					return this._preview();
				},

				onImportColumn() {
					this._impEdited = true;
					return this._preview();
				},

				onImportAi() {
					return this._preview();
				},

				async onImportConfirm() {
					const m = this._imp();
					const d = m.getData();
					m.setProperty("/busy", true);
					m.setProperty("/error", "");
					try {
						await this.store.importRunbook({ name: d.name.trim(), type: d.type, landscape: d.landscape || undefined, plannedStart: d.start ? d.start.toISOString() : undefined, tasks: JSON.stringify(this._impTasks) });
						this.byId("coImportDialog").close();
						this.toast(this.text("coImpDone", [this._impTasks.length]));
						this._runbook();
					} catch (e) {
						m.setProperty("/error", this.errorMessage(e));
					} finally {
						m.setProperty("/busy", false);
					}
				}
			})
		);
	}
);
