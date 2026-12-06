sap.ui.define(["sap/ui/core/mvc/Controller", "sap/ui/model/json/JSONModel", "sap/m/MessageBox", "sap/m/MessageToast"], function (Controller, JSONModel, MessageBox, MessageToast) {
	"use strict";

	return Controller.extend("quickreview.controller.BaseController", {
		getApi() {
			return this.getOwnerComponent().api;
		},

		getBus() {
			return this.getOwnerComponent().bus;
		},

		getRouter() {
			return this.getOwnerComponent().getRouter();
		},

		appModel() {
			return this.getOwnerComponent().getModel("app");
		},

		text(key, args) {
			return this.getOwnerComponent().getModel("i18n").getResourceBundle().getText(key, args);
		},

		initViewModel(data) {
			const model = new JSONModel(data);
			model.setSizeLimit(10000);
			this.getView().setModel(model, "view");
			return model;
		},

		viewModel() {
			return this.getView().getModel("view");
		},

		errorMessage(error) {
			return error instanceof Error ? error.message : String(error);
		},

		/** Runs an async step; a failure ends up in the error strip bound to {view>/error}. */
		async attempt(work, busyPath) {
			const model = this.viewModel();
			if (model) model.setProperty("/error", "");
			if (busyPath && model) model.setProperty(busyPath, true);
			try {
				return await work();
			} catch (e) {
				if (model) model.setProperty("/error", this.errorMessage(e));
				else MessageBox.error(this.errorMessage(e));
				return undefined;
			} finally {
				if (busyPath && model) model.setProperty(busyPath, false);
			}
		},

		toast(text) {
			MessageToast.show(text, { width: "auto" });
		},

		confirm(text, title, actionText) {
			return new Promise((resolve) => {
				MessageBox.confirm(text, {
					title,
					actions: [actionText, MessageBox.Action.CANCEL],
					emphasizedAction: actionText,
					onClose: (action) => resolve(action === actionText)
				});
			});
		},

		/** Loads fragment/<name>.fragment.xml once (controls found with this.byId). */
		async dialog(name) {
			this._dialogs = this._dialogs || {};
			if (!this._dialogs[name]) this._dialogs[name] = await this.loadFragment({ name: "quickreview.fragment." + name });
			return this._dialogs[name];
		},

		/** The open project as the shell knows it; the rail and the top bar follow it. */
		setProject(project) {
			this.appModel().setProperty("/project", project || null);
		},

		/** Makes sure the project of the route is known (after a reload the overview may not be loaded yet). */
		async projectFromRoute(id) {
			let p = this.appModel()
				.getProperty("/projects")
				.find((x) => x.ID === id);
			if (!p) {
				await this.getOwnerComponent().refresh();
				p = this.appModel()
					.getProperty("/projects")
					.find((x) => x.ID === id);
			}
			this.setProject(p || null);
			return p || null;
		},

		providerLabel(id) {
			const p = (this.appModel().getProperty("/providers") || []).find((x) => x.id === id);
			return p ? p.label : id === "fake-review-ai" ? "Test AI" : id || "";
		},

		severityOf(id) {
			const meta = this.appModel().getProperty("/meta");
			return ((meta && meta.severities) || []).find((s) => s.id === id) || { id, label: id };
		},

		categoryOf(id) {
			const meta = this.appModel().getProperty("/meta");
			return ((meta && meta.categories) || []).find((s) => s.id === id) || { id, label: id, icon: "sap-icon://checklist-item" };
		}
	});
});
