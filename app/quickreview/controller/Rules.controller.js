sap.ui.define(
	["quickreview/controller/BaseController", "quickreview/util/Format", "quickreview/util/Icons", "sap/ui/model/json/JSONModel", "sap/m/Dialog", "sap/m/Select", "sap/m/Button", "sap/m/Text", "sap/m/Label", "sap/m/VBox", "sap/ui/core/Item"],
	function (BaseController, Format, Icons, JSONModel, Dialog, Select, Button, Text, Label, VBox, Item) {
	"use strict";

	const esc = Format.escape;

	return BaseController.extend("quickreview.controller.Rules", {
		onInit() {
			// the guidelines and rules of one project (each project, often each client, has its own): Settings › Guidelines
			this.initViewModel({ projectName: "", rules: [], shown: [], guidelines: [], docsHtml: "", query: "", category: "all", categories: [], countText: "", loaded: false, error: "" });
			for (const route of ["rules", "guidelines"]) this.getRouter().getRoute(route).attachPatternMatched((e) => this._show(e.getParameter("arguments").id), this);
			this.getView().addEventDelegate({
				onclick: (e) => {
					const del = e.target.closest && e.target.closest("[data-del-doc]");
					if (del) this._deleteDoc(del.dataset.delDoc);
				}
			});
		},

		async _show(projectID) {
			this._pid = projectID;
			const vm = this.viewModel();
			vm.setProperty("/loaded", false);
			const p = await this.projectFromRoute(projectID);
			vm.setProperty("/projectName", p ? p.name : "");
			const meta = this.appModel().getProperty("/meta") || { categories: [] };
			vm.setProperty("/categories", [{ id: "all", label: this.text("allCategories") }].concat(meta.categories));
			await this._load();
		},

		autoRefresh: true,

		/** The Refresh button of QuickDev. */
		refreshPage() {
			return this._load();
		},

		async _load() {
			const vm = this.viewModel();
			await this.attempt(async () => {
				const [rules, guidelines] = await Promise.all([this.getApi().rules(this._pid), this.getApi().guidelines(this._pid)]);
				vm.setProperty(
					"/rules",
					rules.map((r) => Object.assign(r, { editable: true }))
				);
				vm.setProperty("/guidelines", guidelines);
				vm.setProperty("/docsHtml", this._docs(guidelines));
				this._filter();
			});
			vm.setProperty("/loaded", true);
		},

		_docs(docs) {
			if (!docs.length) return "";
			return (
				`<div class="qrDocs"><div class="qrDocsTitle">${esc(this.text("guidelineDocs"))}</div><div class="qrDocList">` +
				docs
					.map(
						(d) =>
							`<div class="qrDoc">${Icons.html(d.kind === "pdf" ? "pdf-attachment" : d.kind === "docx" ? "doc-attachment" : "document-text", "qrDocIcon")}<div class="qrDocMain"><div class="qrDocName">${esc(d.name)}</div><div class="qrDocMeta">${esc(this.text("docMeta", [d.rules, d.sections, Format.ago(d.createdAt)]))}</div></div><button type="button" class="qrCopy" data-del-doc="${esc(d.ID)}" title="${esc(this.text("deleteDocTooltip"))}">${Icons.html("delete")}</button></div>`
					)
					.join("") +
				"</div></div>"
			);
		},

		onSearch(e) {
			this.viewModel().setProperty("/query", (e.getParameter("newValue") || "").toLowerCase());
			this._filter();
		},

		onFilter() {
			this._filter();
		},

		_filter() {
			const vm = this.viewModel();
			const q = vm.getProperty("/query");
			const cat = vm.getProperty("/category");
			const rules = vm.getProperty("/rules");
			const shown = rules.filter(
				(r) =>
					(cat === "all" || r.category === cat) &&
					(!q || (r.code + " " + r.title + " " + (r.description || "") + " " + (r.source || "")).toLowerCase().includes(q))
			);
			vm.setProperty("/shown", shown);
			vm.setProperty("/countText", this.text("rulesShown", [shown.length, rules.length, rules.filter((r) => r.enabled).length]));
		},

		sevChip(sev) {
			return sev ? `<span class="qdChip qdChip-${esc(sev)} qdChipDot">${esc(this.severityOf(sev).label)}</span>` : "<span></span>";
		},

		filesText(globs) {
			const list = String(globs || "")
				.split(",")
				.map((g) => g.trim())
				.filter(Boolean);
			return list.length ? list.join(", ") : this.text("allFiles");
		},

		// ---- copy the guidelines of another project (the same client's standards)

		async onCopyFrom() {
			const others = (this.appModel().getProperty("/projects") || []).filter((p) => p.ID !== this._pid);
			if (!others.length) return this.toast(this.text("copyNoOther"));
			const select = new Select({ width: "100%", items: others.map((p) => new Item({ key: p.ID, text: `${p.name}${p.rules ? ` (${this.text("nRules", [p.rules])})` : ""}` })) });
			const dialog = new Dialog({
				title: this.text("copyTitle"),
				contentWidth: "26rem",
				content: [
					new VBox({
						renderType: "Bare",
						items: [new Text({ text: this.text("copyText", [this.viewModel().getProperty("/projectName")]) }).addStyleClass("qdMuted sapUiSmallMarginBottom"), new Label({ text: this.text("copyFrom"), labelFor: select }), select]
					}).addStyleClass("sapUiSmallMargin")
				],
				beginButton: new Button({
					text: this.text("copyButton"),
					type: "Emphasized",
					press: async () => {
						dialog.setBusy(true);
						const res = await this.attempt(() => this.getApi().copyRules(this._pid, select.getSelectedKey()));
						dialog.close();
						if (res) {
							this.toast(this.text("copied", [res.added, res.from]));
							await this._load();
							this.getOwnerComponent().refresh();
						}
					}
				}),
				endButton: new Button({ text: this.text("cancel"), press: () => dialog.close() }),
				afterClose: () => dialog.destroy()
			});
			this.getView().addDependent(dialog);
			dialog.open();
		},

		checkIcon(r) {
			if (!r || !r.check) return "<span></span>";
			return r.checkProblem ? `<span class="qrCheckBad" title="${esc(r.checkProblem)}">${Icons.html("alert")}</span>` : `<span class="qrCheckOk" title="${esc(this.text("hasPattern"))}">${Icons.html("syntax")}</span>`;
		},

		async onToggleRule(e) {
			const r = e.getSource().getBindingContext("view").getObject();
			await this.attempt(() => this.getApi().saveRule(r.ID, null, { enabled: e.getParameter("state") }));
			this._filter();
			this.getOwnerComponent().refresh();
		},

		async onPack(e) {
			const item = e.getParameter("item");
			const pack = item.getCustomData()[0].getValue();
			await this._addPack(pack);
		},

		async onPackCard(e) {
			await this._addPack(e.getSource().getBindingContext("app").getProperty("id"));
		},

		async _addPack(pack) {
			const res = await this.attempt(() => this.getApi().addPack(this._pid, pack));
			if (!res) return;
			this.toast(res.added ? this.text("packAdded", [res.added]) : this.text("packAlready"));
			await this._load();
			this.getOwnerComponent().refresh();
		},

		// ---- one rule

		async _openRule(r) {
			const dialog = await this.dialog("RuleDialog");
			const ex = (r && r.examples) || {};
			dialog.setModel(
				new JSONModel({
					ID: r ? r.ID : null,
					code: r ? r.code : "",
					title: r ? r.title : "",
					description: r ? r.description || "" : "",
					severity: r ? r.severity : "major",
					category: r ? r.category : "general",
					appliesTo: r ? r.appliesTo || "" : "",
					check: r ? r.check || "" : "",
					bad: ex.bad || "",
					good: ex.good || "",
					editable: r ? r.editable : true,
					sourceText: r && r.source ? this.text("sourceIs", [r.source]) : "",
					busy: false,
					error: ""
				}),
				"rule"
			);
			dialog.open();
		},

		onNewRule() {
			this._openRule(null);
		},

		onEditRule(e) {
			this._openRule(e.getParameter("listItem").getBindingContext("view").getObject());
		},

		async onSaveRule() {
			const m = this.byId("ruleDialog").getModel("rule");
			const d = m.getData();
			m.setProperty("/busy", true);
			try {
				await this.getApi().saveRule(d.ID, this._pid, {
					code: d.code,
					title: d.title,
					description: d.description,
					severity: d.severity,
					category: d.category,
					appliesTo: d.appliesTo,
					check: d.check || null,
					examples: d.bad || d.good ? { bad: d.bad, good: d.good } : null
				});
				this.byId("ruleDialog").close();
				this.toast(this.text("ruleSaved"));
				await this._load();
				this.getOwnerComponent().refresh();
			} catch (err) {
				m.setProperty("/error", this.errorMessage(err));
			} finally {
				m.setProperty("/busy", false);
			}
		},

		async onDeleteRule() {
			const m = this.byId("ruleDialog").getModel("rule");
			if (!(await this.confirm(this.text("deleteRuleConfirm", [m.getProperty("/code")]), this.text("delete"), this.text("delete")))) return;
			await this.getApi().deleteRule(m.getProperty("/ID"));
			this.byId("ruleDialog").close();
			await this._load();
			this.getOwnerComponent().refresh();
		},

		onCloseRule() {
			this.byId("ruleDialog").close();
		},

		async _deleteDoc(id) {
			const doc = this.viewModel()
				.getProperty("/guidelines")
				.find((d) => d.ID === id);
			if (!doc || !(await this.confirm(this.text("deleteDocConfirm", [doc.name]), this.text("delete"), this.text("delete")))) return;
			await this.attempt(() => this.getApi().deleteGuideline(id));
			await this._load();
		},

		// ---- import a guideline document

		async onImport() {
			const dialog = await this.dialog("ImportDialog");
			const provider = this.appModel().getProperty("/provider");
			dialog.setModel(
				new JSONModel({
					step: 1,
					mode: "file",
					name: "",
					text: "",
					content: "",
					fileText: "",
					scope: "project",
					provider,
					proposals: [],
					selectedCount: 0,
					saveText: "",
					info: "",
					warning: "",
					usedAi: false,
					guidelineID: null,
					busy: false,
					error: ""
				}),
				"imp"
			);
			const up = this.byId("guideFile");
			if (up) up.clear();
			dialog.open();
		},

		onFileChosen(e) {
			const m = this.byId("importDialog").getModel("imp");
			const file = e.getParameter("files") && e.getParameter("files")[0];
			if (!file) return;
			if (file.size > 8 * 1024 * 1024) return m.setProperty("/error", this.text("fileTooBig"));
			const reader = new FileReader();
			reader.onload = () => {
				const s = String(reader.result);
				m.setProperty("/content", s.slice(s.indexOf(",") + 1));
				m.setProperty("/name", file.name);
				m.setProperty("/fileText", this.text("fileReady", [file.name, Math.max(1, Math.round(file.size / 1024))]));
				m.setProperty("/error", "");
			};
			reader.readAsDataURL(file);
		},

		async onReadDocument() {
			const m = this.byId("importDialog").getModel("imp");
			const d = m.getData();
			const projectID = this._pid;
			m.setProperty("/busy", true);
			m.setProperty("/error", "");
			try {
				const res = await this.getApi().uploadGuideline({
					projectID,
					name: d.mode === "file" ? d.name : d.name || "Pasted guideline",
					content: d.mode === "file" ? d.content : d.text,
					isText: d.mode === "paste",
					provider: d.provider,
					model: null
				});
				const proposals = res.proposals.map((p) => Object.assign(p, { selected: true }));
				m.setProperty("/proposals", proposals);
				m.setProperty("/guidelineID", res.guideline.ID);
				m.setProperty("/usedAi", res.usedAi);
				m.setProperty("/info", res.usedAi ? this.text("proposedByAi", [proposals.length, this.providerLabel(d.provider)]) : this.text("proposedByWording", [proposals.length]));
				m.setProperty("/warning", [res.guideline.warning, res.aiError ? this.text("aiFailedFallback", [res.aiError]) : ""].filter(Boolean).join(" "));
				m.setProperty("/step", 2);
				this._countSelected();
			} catch (err) {
				m.setProperty("/error", this.errorMessage(err));
			} finally {
				m.setProperty("/busy", false);
			}
		},

		onProposalSelect() {
			this._countSelected();
		},

		_countSelected() {
			const m = this.byId("importDialog").getModel("imp");
			const n = m.getProperty("/proposals").filter((p) => p.selected).length;
			m.setProperty("/selectedCount", n);
			m.setProperty("/saveText", this.text("saveNRules", [n]));
		},

		onImportBack() {
			this.byId("importDialog").getModel("imp").setProperty("/step", 1);
		},

		async onSaveProposals() {
			const m = this.byId("importDialog").getModel("imp");
			const d = m.getData();
			const rules = d.proposals
				.filter((p) => p.selected)
				.map((p) => ({ code: p.code, title: p.title, description: p.description, severity: p.severity, category: p.category, appliesTo: p.appliesTo || "", source: p.source, examples: p.examples || null, origin: d.usedAi ? "ai" : "import" }));
			m.setProperty("/busy", true);
			try {
				const res = await this.getApi().saveRules(this._pid, d.guidelineID, rules);
				this.byId("importDialog").close();
				this.toast(this.text("rulesAdded", [res.added]));
				await this._load();
				this.getOwnerComponent().refresh();
			} catch (err) {
				m.setProperty("/error", this.errorMessage(err));
			} finally {
				m.setProperty("/busy", false);
			}
		},

		onCloseImport() {
			this.byId("importDialog").close();
		}
	});
}
);
