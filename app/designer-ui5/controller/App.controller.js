sap.ui.define(
	["tourd/designer/controller/BaseController", "tourd/designer/util/Format", "sap/ui/model/json/JSONModel"],
	function (BaseController, Format, JSONModel) {
		"use strict";

		// The root of the designer's areas in QuickDev (Design, Go-live, Files, Testing scripts). The header, menu, search and
		// theme belong to the QuickDev shell; it calls onHelp and onExtension (the recorder) through the component's suiteAction.
		return BaseController.extend("tourd.designer.controller.App", {
			onInit() {
				// the help button of the header follows the help panel (the help layer announces opening and closing)
				this._onHelpState = () => this.appModel().setProperty("/helpOpen", !!(window.sap && sap.ui.require("tourd/HelpLayer") && sap.ui.require("tourd/HelpLayer").isOpen()));
				window.addEventListener("tourd:help:opened", this._onHelpState);
				window.addEventListener("tourd:help:closed", this._onHelpState);
			},

			onExit() {
				window.removeEventListener("tourd:help:opened", this._onHelpState);
				window.removeEventListener("tourd:help:closed", this._onHelpState);
			},

			/** Opens or closes the help panel at the side of the app. */
			onHelp() {
				const layer = sap.ui.require("tourd/HelpLayer");
				if (layer) layer.toggle();
				this._onHelpState();
			},

			// ---- the browser extension dialog ----

			async onExtension() {
				const dialog = await this.dialog("ExtensionDialog");
				if (!dialog.getModel("ext")) {
					dialog.setModel(
						new JSONModel({
							name: "",
							tokens: [],
							created: null,
							copied: "",
							snippet: "",
							addressCopied: "",
							error: "",
							origin: window.location.origin,
							steps: [1, 2, 3].map((n) => ({ n, html: this.text("extStep" + n) }))
						}),
						"ext"
					);
				}
				await this._loadTokens(dialog);
				dialog.open();
			},

			async _loadTokens(dialog) {
				const model = dialog.getModel("ext");
				try {
					const rows = await this.getApi().extensionTokens();
					model.setProperty(
						"/tokens",
						rows.map((t) => Object.assign({}, t, { createdText: Format.date(t.createdAt), createdAgo: Format.ago(t.createdAt), lastUsedText: t.lastUsedAt ? Format.date(t.lastUsedAt) : this.text("never"), lastUsedAgo: t.lastUsedAt ? Format.ago(t.lastUsedAt) : "" }))
					);
					model.setProperty("/error", "");
				} catch (e) {
					model.setProperty("/error", this.errorMessage(e));
				}
			},

			async onTokenCreate() {
				const dialog = this.byId("extensionDialog");
				const model = dialog.getModel("ext");
				try {
					const row = await this.getApi().createExtensionToken(model.getProperty("/name").trim());
					model.setProperty("/created", { name: row.name, token: row.token });
					model.setProperty("/createdText", this.text("extCreatedFor", [row.name]));
					model.setProperty("/copied", "");
					model.setProperty("/name", "");
					model.setProperty("/error", "");
					await this._loadTokens(dialog);
				} catch (e) {
					model.setProperty("/error", this.errorMessage(e));
				}
			},

			async onTokenRevoke(e) {
				const dialog = this.byId("extensionDialog");
				const row = e.getSource().getBindingContext("ext").getObject();
				try {
					await this.getApi().revokeExtensionToken(row.ID);
					await this._loadTokens(dialog);
				} catch (err) {
					dialog.getModel("ext").setProperty("/error", this.errorMessage(err));
				}
			},

			async onAddressCopy() {
				const model = this.byId("extensionDialog").getModel("ext");
				try {
					await navigator.clipboard.writeText(model.getProperty("/origin"));
					model.setProperty("/addressCopied", this.text("copied"));
				} catch (e) {
					model.setProperty("/addressCopied", this.text("copyFailed"));
				}
			},

			async onTokenCopy() {
				const model = this.byId("extensionDialog").getModel("ext");
				try {
					await navigator.clipboard.writeText(model.getProperty("/created/token"));
					model.setProperty("/copied", this.text("copied"));
				} catch (e) {
					model.setProperty("/copied", this.text("copyFailed"));
				}
			},

			/** The recorder as a console snippet: the server builds it (the same text the React designer copies). */
			async onSnippetCopy() {
				const model = this.byId("extensionDialog").getModel("ext");
				try {
					const res = await fetch("/live/recorder.js");
					if (!res.ok) throw new Error(res.status + " " + res.statusText);
					await navigator.clipboard.writeText(await res.text());
					model.setProperty("/snippet", this.text("copied"));
				} catch (e) {
					model.setProperty("/snippet", this.text("copyFailed"));
				}
			},

			onExtensionClose() {
				this.byId("extensionDialog").close();
			},

			onExtensionAfterClose() {
				this.byId("extensionDialog").getModel("ext").setProperty("/created", null); // the token is not shown again once the dialog is closed
			}
		});
	}
);
