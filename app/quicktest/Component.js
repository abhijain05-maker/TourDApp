sap.ui.define(
	["sap/ui/core/UIComponent", "sap/ui/model/json/JSONModel", "sap/ui/core/EventBus", "sap/ui/Device", "quicktest/util/Api", "quicktest/util/Meta", "quicktest/util/Theme"],
	function (UIComponent, JSONModel, EventBus, Device, Api, Meta, Theme) {
		"use strict";

		return UIComponent.extend("quicktest.Component", {
			metadata: { manifest: "json", interfaces: ["sap.ui.core.IAsyncContentCreation"] },

			init() {
				UIComponent.prototype.init.apply(this, arguments);
				this.api = Api;
				// screens tell each other that data changed: "qt" / "changed" { what }, and "qt" / "projectChanged"
				this.bus = new EventBus();
				// "recent" feeds the side navigation, "project" is the project the open page shows, "ai" what the server can do
				this.setModel(
					new JSONModel({
						projects: [],
						recent: [],
						project: null,
						navKey: "projects",
						theme: Theme.choice(),
						themeText: Theme.label(Theme.choice()),
						navExpanded: Device.resize.width >= 1180,
						providers: [],
						provider: "rules",
						aiReady: false
					}),
					"app"
				);
				Theme.init();
				this.refreshProjects();
				this.loadProviders();
				// the screens draw their chips and filters from the vocabulary: wait for it (it is fast, and has a fallback)
				Meta.load(Api).then(() => this.getRouter().initialize());
				// inside QuickDev the header's Help button starts the help of the open area (suiteAction)
				if (!(this.getComponentData() && this.getComponentData().suite)) {
					var oHelpOwner = this;
					sap.ui.require(["tourd/HelpLayer"], function (HelpLayer) {
						HelpLayer.start(sap.ui.require.toUrl("tourd/help.json"), { component: oHelpOwner });
					});
				}
			},

			/** The side navigation and the command palette list the newest projects. */
			async refreshProjects() {
				const model = this.getModel("app");
				try {
					const projects = await Api.projects();
					model.setProperty("/projects", projects);
					model.setProperty("/recent", projects.slice(0, 8));
					return projects;
				} catch (e) {
					model.setProperty("/projects", []);
					model.setProperty("/recent", []);
					return [];
				}
			},

			/**
			 * Which AI providers the server has. The default is the one the server's .env sets (TOURD_LLM_PROVIDER), the same in
			 * every area of QuickDev; a dialog may still pick another configured one. "rules" always works (and means: no AI).
			 */
			async loadProviders() {
				const model = this.getModel("app");
				let providers = [];
				let env = null;
				try {
					[providers, env] = await Promise.all([Api.providers(), fetch("/odata/v4/quickdev/ai()").then((r) => (r.ok ? r.json() : null))]);
				} catch (e) {
					/* the server is not reachable: the screens show their own error */
				}
				providers = providers || [];
				const usable = providers.filter((p) => p.configured && p.id !== "rules");
				const fromEnv = env && typeof env.value === "string" ? JSON.parse(env.value).id : "rules";
				const choice = providers.some((p) => p.id === fromEnv && (p.configured || p.id === "rules")) ? fromEnv : "rules";
				// every provider is listed: one that is not set up yet is shown, but cannot be chosen (the Setup tab says how)
				model.setProperty("/providers", providers.map((p) => Object.assign({}, p, { usable: p.id === "rules" || p.configured, text: p.id === "rules" || p.configured ? p.label : p.label + " (" + this.getModel("i18n").getResourceBundle().getText("notSetUp") + ")" })));
				model.setProperty("/aiReady", usable.length > 0);
				model.setProperty("/provider", choice);
			},

			/** A provider for this session only: .env stays the default. */
			setProvider(id) {
				this.getModel("app").setProperty("/provider", id);
			},

			/** The QuickDev header's buttons: "help" toggles the help panel, "recorder" opens the extension dialog. */
			suiteAction(name) {
				// help needs no screen of ours: it works while the area is still being created
				if (name === "help" || name === "help-show") return this._suiteHelp(name === "help");
				const root = this.getRootControl();
				const ctrl = root && root.getController();
				if (!ctrl) return false;
				if (name === "recorder") ctrl.onExtension();
				else return false;
				return true;
			},

			/**
			 * The help panel is one per page (tourd/HelpLayer): the area that is open shows its own help (its own help.json, not
			 * the "tourd/help.json" of whichever area loaded last). toggle: open or close; otherwise make sure it shows ours.
			 */
			_suiteHelp(toggle) {
				const layer = sap.ui.require("tourd/HelpLayer");
				if (!layer) {
					sap.ui.require(["tourd/HelpLayer"], () => this._suiteHelp(toggle));
					return true;
				}
				const mine = this._helpSession && layer.getActive() === this._helpSession;
				if (mine && toggle) layer.toggle();
				else if (!mine)
					layer.start(sap.ui.require.toUrl("quicktest/tourd/help.json"), { component: this, open: true }).then((session) => {
						this._helpSession = session;
					});
				return true;
			},

			/** What the command palette (Ctrl+K) offers. Screens register their own commands while they are shown. */
			registerCommands(owner, commands) {
				this._commands = this._commands || {};
				this._commands[owner] = commands;
			},

			unregisterCommands(owner) {
				if (this._commands) delete this._commands[owner];
			},

			getCommands() {
				return Object.values(this._commands || {}).flat();
			},

			getContentDensityClass() {
				return Device.support.touch ? "sapUiSizeCozy" : "sapUiSizeCompact";
			}
		});
	}
);
