sap.ui.define(["sap/ui/core/mvc/Controller", "sap/m/MessageToast", "sap/m/MessageBox", "sap/ui/model/json/JSONModel", "sap/ui/core/Fragment"], function (Controller, MessageToast, MessageBox, JSONModel, Fragment) {
	"use strict";

	return Controller.extend("quickdev.controller.BaseController", {
		shell() {
			return this.getOwnerComponent();
		},
		appModel() {
			return this.getOwnerComponent().getModel("app");
		},
		viewModel() {
			return this.getView().getModel("view");
		},
		initViewModel(data) {
			this.getView().setModel(new JSONModel(data), "view");
			return this.viewModel();
		},
		text(key, args) {
			return this.getOwnerComponent().getModel("i18n").getResourceBundle().getText(key, args);
		},
		go(hash, replace) {
			this.getOwnerComponent().go(hash, replace);
		},
		toast(msg) {
			MessageToast.show(msg);
		},
		fail(e) {
			MessageBox.error((e && e.message) || String(e));
		},
		confirm(message, title, ok) {
			return new Promise((resolve) =>
				MessageBox.confirm(message, { title, actions: [ok || MessageBox.Action.OK, MessageBox.Action.CANCEL], emphasizedAction: ok || MessageBox.Action.OK, onClose: (a) => resolve(a === (ok || MessageBox.Action.OK)) })
			);
		},
		/** A fragment of fragment/<name>, loaded once with this controller. */
		async fragment(name) {
			this._fragments = this._fragments || {};
			if (!this._fragments[name]) {
				this._fragments[name] = Fragment.load({ id: this.getView().getId(), name: "quickdev.fragment." + name, controller: this }).then((f) => {
					this.getView().addDependent(f);
					return f;
				});
			}
			return this._fragments[name];
		},
		async attempt(work, busyPath) {
			const vm = this.viewModel();
			if (busyPath && vm) vm.setProperty(busyPath, true);
			try {
				return await work();
			} catch (e) {
				this.fail(e);
				return undefined;
			} finally {
				if (busyPath && vm) vm.setProperty(busyPath, false);
			}
		}
	});
});
