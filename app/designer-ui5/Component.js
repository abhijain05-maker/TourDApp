sap.ui.define(
	["sap/ui/core/UIComponent", "sap/ui/model/json/JSONModel", "sap/ui/core/EventBus", "sap/ui/Device", "tourd/designer/util/Api", "tourd/designer/util/Theme", "tourd/designer/util/Readiness", "tourd/designer/util/Cutover"],
	function (UIComponent, JSONModel, EventBus, Device, Api, Theme, Readiness, Cutover) {
		"use strict";

		return UIComponent.extend("tourd.designer.Component", {
			metadata: { manifest: "json", interfaces: ["sap.ui.core.IAsyncContentCreation"] },

			init() {
				UIComponent.prototype.init.apply(this, arguments);
				this.api = Api;
				// tabs tell each other (and the project page) that data changed: "tourd" / "changed" { what, projectId }
				this.bus = new EventBus();
				// "recent" feeds the side navigation, "project" is the project the open page shows
				this.setModel(
					new JSONModel({
						projects: [],
						recent: [],
						project: null,
						navKey: "projects",
						theme: Theme.choice(),
						themeText: Theme.label(Theme.choice()),
						navExpanded: Device.resize.width >= 1180
					}),
					"app"
				);
				// the readiness checklist of the open project: shared by its tabs and the tiles of the project page
				this.readiness = new Readiness(this);
				this.setModel(this.readiness.model, "readiness");
				// the cutover plans of the open project: shared by its tabs and the tiles of the project page
				this.cutover = new Cutover(this);
				this.setModel(this.cutover.model, "cutover");
				Theme.init();
				this.refreshProjects();
				this._mapRoutes();
				this.getRouter().initialize();
				// inside QuickDev the header's Help button starts the help of the open area (suiteAction)
				if (!(this.getComponentData() && this.getComponentData().suite)) {
					var oHelpOwner = this;
					sap.ui.require(["tourd/HelpLayer"], function (HelpLayer) {
						HelpLayer.start(sap.ui.require.toUrl("tourd/help.json"), { component: oHelpOwner });
					});
				}
			},

			/**
			 * Inside QuickDev a project's tabs live in different areas, each with its own link (manifest routes design, golive,
			 * files, scripts). The screens still say navTo("project", { id, "?query": { tab } }) and navTo("tour", { id }): the
			 * tab picks the route here, and the tour and test plan editors get the open project's ID.
			 */
			_mapRoutes() {
				const router = this.getRouter();
				const navTo = router.navTo.bind(router);
				const AREA = { sources: "files", recordings: "design", tours: "design", help: "design", tests: "scripts", readiness: "golive", checklist: "golive", cutover: "golive", runbook: "golive" };
				router.navTo = (name, params, ...rest) => {
					const p = Object.assign({}, params);
					if (name === "project") {
						const query = Object.assign({}, p["?query"]);
						name = AREA[query.tab] || "design";
						if (name === "files" || name === "scripts") delete query.tab;
						if (Object.keys(query).length) p["?query"] = query;
						else delete p["?query"];
					} else if ((name === "tour" || name === "testplan") && !p.pid) {
						const project = this.getModel("app").getProperty("/project");
						p.pid = (project && project.ID) || p.projectID || "-";
					}
					return navTo(name, p, ...rest);
				};
			},

			/** The QuickDev header's buttons: "help" toggles the help panel, "recorder" opens the extension dialog. */
			suiteAction(name) {
				// help needs no screen of ours: it works while the area is still being created
				if (name === "help" || name === "help-show") return this._suiteHelp(name === "help");
				const root = this.getRootControl();
				const ctrl = root && root.getController();
				if (!ctrl) return false;
				if (name === "recorder") ctrl.onExtension();
				// the agent changed something: the screens that are open show it
				else if (name === "reload-files") this.bus.publish("tourd", "tabShown", { key: "sources" });
				else if (name === "reload-cutover") this.cutover.refreshOverview().then(() => this.cutover.loadPlan());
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
					layer.start(sap.ui.require.toUrl("tourd/designer/tourd/help.json"), { component: this, open: true }).then((session) => {
						this._helpSession = session;
					});
				return true;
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
