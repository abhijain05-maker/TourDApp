sap.ui.define(
	[
		"quickdev/controller/BaseController",
		"quickdev/util/Areas",
		"quickdev/controller/AskAi",
		"quickdev/util/PageReader",
		"qd/util/Theme",
		"sap/tnt/NavigationListItem",
		"sap/tnt/NavigationListGroup",
		"sap/m/Menu",
		"sap/m/MenuItem",
		"sap/m/MessageBox",
		"sap/m/MessageToast",
		"sap/ui/model/json/JSONModel",
		"sap/ui/core/CustomData"
	],
	function (BaseController, Areas, AskAi, PageReader, Theme, NavigationListItem, NavigationListGroup, Menu, MenuItem, MessageBox, MessageToast, JSONModel, CustomData) {
		"use strict";

		return BaseController.extend("quickdev.controller.App", {
			onInit() {
				this.getView().addStyleClass(this.shell().getContentDensityClass());
				this._buildNav();
				if (this.shell().only) {
					const name = "QuickDev " + this.text(Areas.byKey[this.shell().only].text);
					const brand = this.byId("brand");
					brand.setContent(brand.getContent().replace(/(qdBrandName">)[^<]*/, "$1" + name));
					document.title = name;
				}
				const m = this.appModel();
				// the project part of the menu follows the open project; the open area unfolds
				m.bindProperty("/project").attachChange(() => this._buildNav());
				m.bindProperty("/loc").attachChange(() => this._unfold());
				this._onKey = (e) => {
					const k = e.key && e.key.toLowerCase();
					if ((e.ctrlKey || e.metaKey) && k === "k") {
						e.preventDefault();
						this.onPalette();
					} else if ((e.ctrlKey || e.metaKey) && k === "j") {
						e.preventDefault();
						this.onAgent();
					}
				};
				window.addEventListener("keydown", this._onKey, true);
				// the Help button follows the help panel; a new area shows its own help (or none)
				this._onHelpState = () => this.byId("helpButton").setPressed(this._helpOpen());
				window.addEventListener("tourd:help:opened", this._onHelpState);
				window.addEventListener("tourd:help:closed", this._onHelpState);
				this.shell().bus.subscribe("quickdev", "located", () => this._syncHelp());
				// "Ask AI" on whatever the user points at
				this._askAi = new AskAi(this, (item) => this.askAbout(item));
			},

			_helpOpen() {
				const layer = sap.ui.require("tourd/HelpLayer");
				return !!(layer && layer.isOpen());
			},

			_syncHelp() {
				if (!this._helpOpen()) return;
				// an area shows its own help; Home and the dashboard show the shell's
				if (!this._areaAction("help-show")) this.shell().suiteHelp(false);
			},

			onExit() {
				window.removeEventListener("keydown", this._onKey, true);
				window.removeEventListener("tourd:help:opened", this._onHelpState);
				window.removeEventListener("tourd:help:closed", this._onHelpState);
				this._askAi.destroy();
			},

			// ------------------------------------------------------------ side navigation

			_buildNav() {
				const list = this.byId("navList");
				const project = this.appModel().getProperty("/project");
				list.destroyItems();
				list.addItem(new NavigationListItem({ key: "home", text: this.text("navHome"), icon: "sap-icon://home" }));
				if (!project) return;
				const group = new NavigationListGroup({ text: project.name, expanded: true });
				for (const a of this.shell().areas()) {
					const item = new NavigationListItem({ key: a.key, text: this.text(a.text), icon: a.icon, expanded: false });
					// a step this project does without stays usable, but quiet
					if ((project.skipSteps || []).includes(a.key)) {
						// an item of the list is no control: it takes no style class, but it writes its custom data
						item.addCustomData(new CustomData({ key: "qd-skipped", value: "true", writeToDom: true }));
						item.setTooltip(this.text("stepSkippedTitle", [this.text(a.text)]));
					}
					for (const s of a.sections || []) item.addItem(new NavigationListItem({ key: `${a.key}.${s.key}`, text: this.text(s.text) }));
					group.addItem(item);
				}
				list.addItem(group);
				this._unfold();
			},

			/** The area that is open shows its sections; the others fold. */
			_unfold() {
				const area = this.appModel().getProperty("/loc/area");
				const list = this.byId("navList");
				// the items are rebuilt with the project: select again what the location says
				this.byId("sideNav").setSelectedKey(this.appModel().getProperty("/navKey"));
				for (const top of list.getItems()) {
					const items = top.getItems ? top.getItems() : [];
					for (const item of items) if (item.getItems && item.getItems().length) item.setExpanded(item.getKey() === area);
				}
			},

			onNavSelect(e) {
				const key = e.getParameter("item").getKey();
				const project = this.appModel().getProperty("/project");
				if (this.appModel().getProperty("/phone")) this.shell().setNavExpanded(false);
				if (key === "home") return this.go("");
				if (!project) return;
				const [area, section] = key.split(".");
				this.go(Areas.link(project.ID, area, section));
			},

			onToggleNav() {
				this.shell().setNavExpanded(!this.appModel().getProperty("/navExpanded"));
			},

			// ------------------------------------------------------------ header

			crumbText(loc) {
				if (!loc || loc.page !== "area") return "";
				const a = Areas.byKey[loc.area];
				if (!a) return "";
				const s = a.sections && a.sections.find((x) => x.key === loc.section);
				return this.text(a.text) + (s ? "  ›  " + this.text(s.text) : "");
			},

			aiText(ai) {
				if (!ai || !ai.ai) return this.text("aiOff");
				return ai.label;
			},

			aiTooltip(ai) {
				if (!ai) return "";
				if (!ai.ai) return this.text("aiOffTooltip");
				return this.text("aiOnTooltip", [ai.label]);
			},

			onAiInfo() {
				const ai = this.appModel().getProperty("/ai") || {};
				const lines = ai.ai ? this.text("aiInfoOn", [ai.label]) : this.text("aiInfoOff", [ai.wanted || "rules"]);
				MessageBox.information(lines + (ai.problem ? "\n\n" + ai.problem : ""), { title: this.text("aiInfoTitle") });
			},

			/** Switch to another project, staying in the same area and section. */
			onProjectMenu(e) {
				const m = this.appModel();
				const projects = m.getProperty("/projects") || [];
				const loc = m.getProperty("/loc");
				const target = (p) => (loc.page === "area" ? Areas.link(p.ID, loc.area, loc.section) : `p/${p.ID}`);
				const menu = new Menu({
					items: projects
						.slice(0, 30)
						.map((p) => new MenuItem({ text: p.name, icon: "sap-icon://folder-blank", press: () => this.go(target(p)) }))
						.concat([new MenuItem({ text: this.text("allProjects"), icon: "sap-icon://home", startsSection: true, press: () => this.go("") })])
				});
				this.getView().addDependent(menu);
				menu.attachClosed(() => setTimeout(() => menu.destroy(), 0));
				menu.openBy(e.getSource());
			},

			/** Every area as an app of its own, in a new tab and with the same project; from a separate app also the whole QuickDev. */
			onApps(e) {
				const project = this.appModel().getProperty("/project");
				const at = (area) => (project ? "#/" + (area ? Areas.link(project.ID, area) : "p/" + project.ID) : "");
				const open = (url) => () => window.open(sap.ui.require.toUrl("quickdev/" + url), "_blank", "noopener");
				const items = [new MenuItem({ text: this.text("areaSpec") + " (TechGen)", icon: Areas.byKey.spec.icon, press: open("../techgen/index.html") })];
				for (const key of Object.keys(Areas.APPS))
					if (key !== this.shell().only) items.push(new MenuItem({ text: this.text(Areas.byKey[key].text), icon: Areas.byKey[key].icon, press: open("index.html?app=" + key + at(key)) }));
				if (this.shell().only) items.unshift(new MenuItem({ text: this.text("appsAll"), icon: "sap-icon://home", press: open("index.html" + at()) }));
				const menu = new Menu({ title: this.text("apps"), items });
				this.getView().addDependent(menu);
				menu.attachClosed(() => setTimeout(() => menu.destroy(), 0));
				menu.openBy(e.getSource());
			},

			onTheme() {
				Theme.set(Theme.isDark() ? "light" : "dark");
			},

			/**
			 * Reads the open page again from the server. Every page with data has refreshPage(); it resolves with "unsaved" when it
			 * holds changes that are not saved (they stay, nothing is read), and with false when it showed an error of its own.
			 */
			async onRefresh() {
				const m = this.appModel();
				if (m.getProperty("/refreshing")) return;
				m.setProperty("/refreshing", true);
				try {
					const page = this.shell().openController();
					const [home, done] = await Promise.all([this.shell().refresh(), page && page.refreshPage ? page.refreshPage() : true]);
					if (!home) MessageToast.show(this.text("refreshFailed"));
					else if (done === "unsaved") MessageToast.show(this.text("refreshUnsaved"), { duration: 5000 });
					else if (done !== false) MessageToast.show(this.text("refreshed"));
				} catch (e) {
					this.fail(e);
				} finally {
					m.setProperty("/refreshing", false);
				}
			},

			/** Help and the recorder belong to the area that is open (each area component may offer them). */
			_areaAction(name) {
				const loc = this.appModel().getProperty("/loc");
				const comp = loc.comp && this.shell().areaComponent(loc.comp);
				if (comp && typeof comp.suiteAction === "function" && comp.suiteAction(name) !== false) return true;
				return false;
			},

			/** The help of the open area; on Home and the project dashboard (no area) the shell's own help. */
			onHelp() {
				if (!this._areaAction("help")) this.shell().suiteHelp(true);
				setTimeout(this._onHelpState, 300);
			},

			/** Opens the help of the page (the agent's show_help); leaves it open when it is. */
			showHelp() {
				if (this._helpOpen()) return;
				if (!this._areaAction("help")) this.shell().suiteHelp(false);
				setTimeout(this._onHelpState, 300);
			},

			/** The recorder (pairing the browser extension) works from any page: the designer area offers it when the open area does not. */
			async onRecorder() {
				if (this._areaAction("recorder")) return;
				try {
					const designer = await this.shell().ensureArea("designer");
					designer.suiteAction("recorder");
				} catch (e) {
					this.fail(e);
				}
			},

			async onAgent() {
				const m = this.appModel();
				const open = !m.getProperty("/agentOpen");
				if (open && this._askAi.picking) this._askAi.pick(false);
				m.setProperty("/agentOpen", open);
				if (open) {
					if (!this._agent) {
						this._agent = await new Promise((resolve) => sap.ui.require(["quickdev/controller/Agent"], resolve));
						this._agentCtrl = await this._agent.create(this);
					}
					this._agentCtrl.focus();
				}
			},

			/** Puts something of the page into the agent's chat ("Ask AI"). */
			async askAbout(item) {
				if (!this.appModel().getProperty("/agentOpen")) await this.onAgent();
				this._agentCtrl.add(item);
				// a dialog keeps the focus: the chat can be used once it is closed
				if (PageReader.dialogs().length) MessageToast.show(this.text("askAiDialog"));
			},

			/** The next click on the page picks what is added to the chat (touch screens have no pointer to rest on it). */
			pickForAgent() {
				if (this._askAi.picking) return this._askAi.pick(false);
				// on a small screen the chat covers the page: it comes back with what was picked
				if (window.matchMedia("(max-width: 1100px)").matches) this.appModel().setProperty("/agentOpen", false);
				this._askAi.pick(true);
				MessageToast.show(this.text("askAiPick"), { duration: 5000 });
			},

			/** The agent changed something: the pages that are loaded show it. */
			reloadArea(what) {
				const designer = this.shell().areaComponent("designer");
				if (designer) designer.suiteAction("reload-" + what);
			},

			/** Opens the agent with a question already asked (from the palette or a dashboard button). */
			async ask(text) {
				if (!this.appModel().getProperty("/agentOpen")) await this.onAgent();
				this._agentCtrl.send(text);
			},

			// ------------------------------------------------------------ command palette (Ctrl+K)

			async onPalette() {
				const dialog = await this.fragment("CommandPalette");
				if (!dialog.getModel("pal")) dialog.setModel(new JSONModel({ query: "", items: [] }), "pal");
				dialog.getModel("pal").setProperty("/query", "");
				this._filterPalette("");
				dialog.open();
			},

			_commands() {
				const m = this.appModel();
				const project = m.getProperty("/project");
				const go = (h) => () => this.go(h);
				const list = [
					{ group: this.text("palGoTo"), title: this.text("navHome"), icon: "sap-icon://home", run: go("") },
					{ group: this.text("palActions"), title: this.text("newProject"), icon: "sap-icon://add", run: () => this.go("?new=1") },
					{ group: this.text("palActions"), title: this.text("agentButton"), hint: "Ctrl+J", icon: "sap-icon://ai", run: () => this.onAgent() },
					{ group: this.text("palActions"), title: this.text("themeTooltip"), icon: "sap-icon://dark-mode", run: () => this.onTheme() }
				];
				if (project)
					for (const a of this.shell().areas()) {
						list.push({ group: project.name, title: this.text(a.text), icon: a.icon, run: go(Areas.link(project.ID, a.key)) });
						for (const s of a.sections || []) list.push({ group: project.name, title: `${this.text(a.text)} › ${this.text(s.text)}`, icon: s.icon || a.icon, run: go(s.link(project.ID)) });
					}
				for (const p of (m.getProperty("/projects") || []).slice(0, 40)) list.push({ group: this.text("palProjects"), title: p.name, hint: p.appId || "", icon: "sap-icon://folder-blank", run: go(`p/${p.ID}`) });
				return list.concat(
					this.shell()
						.areaCommands()
						.map((c) => ({ ...c, group: c.group || this.text("palActions") }))
				);
			},

			_filterPalette(query) {
				const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
				const items = this._commands()
					.filter((c) => words.every((w) => (c.title + " " + (c.hint || "") + " " + c.group + " " + (c.keywords || "")).toLowerCase().includes(w)))
					.slice(0, 50);
				// the last line always offers to ask the agent
				if (words.length) items.push({ group: this.text("agentButton"), title: this.text("palAsk", [query]), icon: "sap-icon://ai", run: () => this.ask(query) });
				this._palItems = items;
				this.byId("paletteDialog")
					.getModel("pal")
					.setProperty(
						"/items",
						items.map((c, i) => ({ i, title: c.title, group: c.group, hint: c.hint || "", icon: c.icon || "sap-icon://navigation-right-arrow" }))
					);
			},

			onPaletteSearch(e) {
				this._filterPalette(e.getParameter("newValue") ?? e.getParameter("query") ?? "");
			},

			onPaletteSubmit() {
				if (this._palItems && this._palItems[0]) this._runPalette(0);
			},

			onPaletteSelect(e) {
				const item = e.getParameter("listItem") || e.getSource();
				this._runPalette(item.getBindingContext("pal").getProperty("i"));
			},

			_runPalette(i) {
				this.byId("paletteDialog").close();
				const c = this._palItems[i];
				if (c) setTimeout(() => c.run(), 0);
			},

			onPaletteClose() {
				this.byId("paletteDialog").close();
			}
		});
	}
);
