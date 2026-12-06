sap.ui.define(
	["sap/ui/core/UIComponent", "sap/ui/model/json/JSONModel", "sap/ui/core/EventBus", "sap/ui/Device", "quickreview/util/Api", "quickreview/util/Theme"],
	function (UIComponent, JSONModel, EventBus, Device, Api, Theme) {
		"use strict";

		return UIComponent.extend("quickreview.Component", {
			metadata: { manifest: "json", interfaces: ["sap.ui.core.IAsyncContentCreation"] },

			init() {
				UIComponent.prototype.init.apply(this, arguments);
				this.api = Api;
				this.bus = new EventBus();
				this.setModel(
					new JSONModel({
						overview: { projects: [] },
						projects: [],
						project: null, // { ID, name, connection } of the open project
						theme: Theme.isDark() ? "dark" : "light",
						providers: [],
						provider: "rules",
						aiReady: false,
						meta: null,
						phone: Device.system.phone
					}),
					"app"
				);
				Theme.init();
				Theme.onChange((dark) => this.getModel("app").setProperty("/theme", dark ? "dark" : "light"));
				Promise.all([this.loadMeta(), this.loadProviders(), this.refresh()]).finally(() => this.getRouter().initialize());
			},

			async loadMeta() {
				try {
					this.getModel("app").setProperty("/meta", await Api.meta());
				} catch (e) {
					/* the screens show the error of their own calls */
				}
			},

			/** Projects with their repository and latest review (home, project switcher, palette). */
			async refresh() {
				const model = this.getModel("app");
				try {
					const o = await Api.overview();
					model.setProperty("/overview", o);
					model.setProperty("/projects", o.projects);
					const open = model.getProperty("/project");
					if (open) {
						const fresh = o.projects.find((p) => p.ID === open.ID);
						if (fresh) model.setProperty("/project", fresh);
					}
					return o;
				} catch (e) {
					return null;
				}
			},

			/**
			 * Gemini and SAP AI Core are equal choices; "rules" means pattern checks only. The default is the provider the
			 * server's .env sets (TOURD_LLM_PROVIDER), the same for every area of QuickDev; a review can still pick another.
			 */
			async loadProviders() {
				const model = this.getModel("app");
				let list = [];
				let env = null;
				try {
					[list, env] = await Promise.all([Api.providers(), fetch("/odata/v4/quickdev/ai()").then((r) => (r.ok ? r.json() : null))]);
				} catch (e) {
					/* not reachable */
				}
				const known = { gemini: "Google Gemini", "sap-ai-core": "SAP AI Core", rules: "Patterns only (no AI)" };
				const providers = (list || [])
					.filter((p) => known[p.id])
					.map((p) => ({ id: p.id, label: known[p.id], configured: p.id === "rules" || p.configured, model: p.model || "", ai: p.id !== "rules" }))
					.sort((a, b) => ["gemini", "sap-ai-core", "rules"].indexOf(a.id) - ["gemini", "sap-ai-core", "rules"].indexOf(b.id));
				const usable = providers.filter((p) => p.configured && p.ai);
				const fromEnv = env && typeof env.value === "string" ? JSON.parse(env.value).id : "";
				const choice = providers.some((p) => p.id === fromEnv && p.configured) ? fromEnv : "rules";
				model.setProperty("/providers", providers);
				model.setProperty("/aiReady", usable.length > 0);
				model.setProperty("/provider", choice);
			},

			/** The provider of one review (the Review with list); it is not remembered: .env stays the default. */
			setProvider(id) {
				this.getModel("app").setProperty("/provider", id);
			},

			/** The shell's buttons: "help" toggles the help panel of this area; the recorder is not ours (false = not handled). */
			suiteAction(name) {
				if (name === "help" || name === "help-show") return this._suiteHelp(name === "help");
				return false;
			},

			/**
			 * The help panel is one per page (tourd/HelpLayer): the area that is open shows its own help.json. toggle: open or
			 * close; otherwise make sure it shows ours. The topics come from scripts/own-help/quickreview.mjs (npm run help:own).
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
					layer.start(sap.ui.require.toUrl("quickreview/tourd/help.json"), { component: this, open: true }).then((session) => {
						this._helpSession = session;
					});
				return true;
			},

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
				return Device.support.touch && Device.system.phone ? "sapUiSizeCozy" : "sapUiSizeCompact";
			}
		});
	}
);
