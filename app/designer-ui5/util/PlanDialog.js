sap.ui.define(["sap/ui/model/json/JSONModel"], function (JSONModel) {
	"use strict";

	// The dialog that makes, copies and edits a cutover plan. The Plans tab and the Runbook tab both open it, so its
	// handlers are a mixin: a controller spreads PlanDialog into its definition and calls this.openPlanDialog(...).
	// The fragment is fragment/CutoverPlanDialog.fragment.xml.
	return {
		/** @param {"new"|"edit"} mode @param {object} [plan] the shaped plan to edit, or the plan to copy when mode is "new" and copy is true */
		async openPlanDialog(mode, plan, copy) {
			const dialog = await this.dialog("CutoverPlanDialog");
			const store = this.getOwnerComponent().cutover;
			const meta = store.model.getProperty("/meta");
			const plans = store.model.getProperty("/plans");
			const first = meta.planTypes[0] ? meta.planTypes[0].id : "rehearsal";
			const type = plan && mode === "edit" ? plan.type : copy && plan ? plan.type : first;
			const label = (meta.planTypes.find((t) => t.id === type) || { label: "Plan" }).label;
			const model = new JSONModel({
				mode,
				planID: mode === "edit" ? plan.ID : "",
				name: mode === "edit" ? plan.name : copy && plan ? this.text("coCopyName", [plan.name]) : label + " " + (plans.filter((p) => p.type === type).length + 1),
				type,
				landscape: plan ? plan.landscape : "",
				start: mode === "edit" && plan.plannedStart ? new Date(plan.plannedStart) : null,
				hadStart: mode === "edit" && !!plan.plannedStart,
				copyFrom: copy && plan ? plan.ID : "",
				useActuals: true,
				fromReadiness: true,
				types: meta.planTypes,
				copyChoices: [{ key: "", text: this.text("coCopyNone") }].concat(plans.map((p) => ({ key: p.ID, text: p.name }))),
				busy: false,
				error: ""
			});
			dialog.setModel(model, "plan");
			dialog.open();
		},

		onPlanNew() {
			return this.openPlanDialog("new");
		},

		onPlanCopyChange() {
			const m = this.byId("coPlanDialog").getModel("plan");
			const from = (this.getOwnerComponent().cutover.model.getProperty("/plans") || []).find((p) => p.ID === m.getProperty("/copyFrom"));
			if (from) {
				m.setProperty("/type", from.type);
				m.setProperty("/landscape", from.landscape);
				m.setProperty("/name", this.text("coCopyName", [from.name]));
			}
		},

		onPlanCancel() {
			this.byId("coPlanDialog").close();
		},

		async onPlanConfirm() {
			const dialog = this.byId("coPlanDialog");
			const m = dialog.getModel("plan");
			const d = m.getData();
			const store = this.getOwnerComponent().cutover;
			const start = d.start ? d.start.toISOString() : undefined;
			m.setProperty("/busy", true);
			m.setProperty("/error", "");
			try {
				if (d.mode === "edit") {
					await store.updatePlan(d.planID, { name: d.name.trim(), type: d.type, landscape: d.landscape || "", plannedStart: start, clearStart: !start && d.hadStart });
					dialog.close();
				} else {
					await store.createPlan({ name: d.name.trim(), type: d.type, landscape: d.landscape || undefined, plannedStart: start, copyFrom: d.copyFrom || undefined, useActuals: !!d.copyFrom && d.useActuals, fromReadiness: !d.copyFrom && d.fromReadiness });
					dialog.close();
					this.getRouter().navTo("project", { id: this.appModel().getProperty("/project").ID, "?query": { tab: "runbook" } }, true);
				}
			} catch (e) {
				m.setProperty("/error", this.errorMessage(e));
			} finally {
				m.setProperty("/busy", false);
			}
		}
	};
});
