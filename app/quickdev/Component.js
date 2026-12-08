sap.ui.define(
	[
		"sap/ui/core/UIComponent",
		"sap/ui/core/Component",
		"sap/ui/core/ComponentContainer",
		"sap/ui/core/mvc/View",
		"sap/ui/core/routing/HashChanger",
		"sap/ui/model/json/JSONModel",
		"sap/ui/core/EventBus",
		"sap/ui/Device",
		"sap/m/InstanceManager",
		"quickdev/util/Api",
		"quickdev/util/Areas",
		"qd/util/Theme"
	],
	function (UIComponent, Component, ComponentContainer, View, HashChanger, JSONModel, EventBus, Device, InstanceManager, Api, Areas, Theme) {
		"use strict";

		const NAV_KEY = "quickdev.nav.expanded";

		// The shell of QuickDev. It owns the header, the side navigation, the home page, the project dashboard and the agent
		// panel. The areas are components of their own (Areas.COMPONENTS): each is created the first time one of its pages
		// is opened, and kept. Every router listens to the same hash with patterns of its own, so the shell only decides
		// which page of the main NavContainer is visible.
		return UIComponent.extend("quickdev.Component", {
			metadata: { manifest: "json", interfaces: ["sap.ui.core.IAsyncContentCreation"] },

			init() {
				UIComponent.prototype.init.apply(this, arguments);
				this.api = Api;
				this.bus = new EventBus();
				// one area as an app of its own (Areas.APPS), or "" for the whole QuickDev
				const app = new URLSearchParams(window.location.search).get("app");
				this.only = Object.prototype.hasOwnProperty.call(Areas.APPS, app) ? app : "";
				let expanded = Device.resize.width >= 1280;
				try {
					const v = localStorage.getItem(NAV_KEY);
					if (v === "0" || v === "1") expanded = v === "1";
				} catch (e) {
					/* not remembered */
				}
				this.setModel(
					new JSONModel({
						home: null, // home() of the service: projects with the state of every area
						projects: [],
						project: null, // the open project: a row of home().projects
						loc: { page: "home", area: "home", section: "" },
						navKey: "home",
						navExpanded: expanded,
						phone: Device.system.phone,
						theme: Theme.isDark() ? "dark" : "light",
						ai: { id: "rules", label: "", model: "", ai: false },
						agentOpen: false,
						areaBusy: false
					}),
					"app"
				);
				this._containers = {};
				this._components = {};
				this._views = {};
				Theme.init();
				Theme.onChange((dark) => this.getModel("app").setProperty("/theme", dark ? "dark" : "light"));
				this.refresh();
				this._keepFresh();

				const hc = HashChanger.getInstance();
				hc.init();
				hc.attachEvent("hashChanged", (e) => this._route(e.getParameter("newHash")));
				this.rootControlLoaded().then(() => {
					const boot = document.getElementById("qdBoot");
					if (boot) boot.remove();
					this._route(hc.getHash());
				});
			},

			/** The areas in the menu: all of them, or those of the separate app. */
			areas() {
				return this.only ? Areas.AREAS.filter((a) => Areas.APPS[this.only].includes(a.key)) : Areas.AREAS;
			},

			/**
			 * Several apps are often open side by side (QuickDev, Testing, TechGen): after a change in another tab the open page
			 * reads again when the user comes back to it. Never while somebody types or a dialog is open; only pages with autoRefresh.
			 */
			_keepFresh() {
				let stale = false;
				let timer;
				const channel = new BroadcastChannel("quickdev");
				const techgen = new BroadcastChannel("techgen");
				channel.onmessage = techgen.onmessage = () => {
					stale = true;
				};
				window.addEventListener("qd:changed", () => channel.postMessage("changed"));
				const back = () => {
					clearTimeout(timer);
					timer = setTimeout(() => {
						const el = document.activeElement;
						const typing = el && (/^(INPUT|TEXTAREA)$/.test(el.tagName) || el.isContentEditable);
						if (!stale || document.hidden || typing || InstanceManager.hasOpenDialog()) return;
						stale = false;
						this.refresh();
						const page = this.openController();
						if (page && page.autoRefresh) page.refreshPage(true);
					}, 300);
				};
				window.addEventListener("focus", back);
				document.addEventListener("visibilitychange", back);
			},

			/** Projects with the state of every area (home page, project switcher, palette, side navigation). */
			async refresh() {
				const m = this.getModel("app");
				try {
					const home = await Api.home();
					m.setProperty("/home", home);
					m.setProperty("/projects", home.projects);
					m.setProperty("/ai", home.ai);
					const open = m.getProperty("/project");
					if (open) m.setProperty("/project", home.projects.find((p) => p.ID === open.ID) || open);
					this.bus.publish("quickdev", "refreshed", home);
					return home;
				} catch (e) {
					m.setProperty("/home", { projects: [], totals: {}, error: e.message });
					return null;
				}
			},

			/**
			 * The help of the shell itself (header, menu, Home, project dashboard), shown when no area is open. The panel is one
			 * per page (tourd/HelpLayer): toggle opens or closes it; otherwise it makes sure the panel shows the shell's topics.
			 * The topics come from scripts/own-help/quickdev.mjs (npm run help:own).
			 */
			suiteHelp(toggle) {
				const layer = sap.ui.require("tourd/HelpLayer");
				if (!layer) {
					sap.ui.require(["tourd/HelpLayer"], () => this.suiteHelp(toggle));
					return;
				}
				const mine = this._helpSession && layer.getActive() === this._helpSession;
				if (mine && toggle) layer.toggle();
				else if (!mine)
					layer.start(sap.ui.require.toUrl("quickdev/tourd/help.json"), { component: this, open: true }).then((session) => {
						this._helpSession = session;
					});
			},

			/** Opens a page of QuickDev: a hash such as "p/<id>/review" (Areas.link gives them). */
			go(hash, replace) {
				const hc = HashChanger.getInstance();
				if (replace) hc.replaceHash(hash);
				else hc.setHash(hash);
			},

			setNavExpanded(expanded) {
				this.getModel("app").setProperty("/navExpanded", expanded);
				try {
					localStorage.setItem(NAV_KEY, expanded ? "1" : "0");
				} catch (e) {
					/* not remembered */
				}
			},

			/** The component of an area, if it was opened already. */
			areaComponent(key) {
				return this._components[key] || null;
			},

			/** The component of an area, created (in the background) if it was not opened yet. */
			async ensureArea(key) {
				await this._container(key);
				return this._components[key];
			},

			/** The controller of the page that is open: Home, the dashboard, or the page inside the open area. */
			openController() {
				const { comp } = this.getModel("app").getProperty("/loc");
				let page = this.getRootControl().byId("pages").getCurrentPage();
				if (comp) {
					const area = this.areaComponent(comp);
					const root = area && area.getRootControl();
					page = root && root.byId(area.getManifestEntry("/sap.ui5/routing/config/controlId")).getCurrentPage();
				}
				return page && page.getController ? page.getController() : null;
			},

			loadedAreaComponents() {
				return Object.values(this._components);
			},

			async _route(hash) {
				const m = this.getModel("app");
				const loc = Areas.parse(hash);
				if (this.only && loc.pid) {
					// the separate app has no dashboard, and leaves other areas to the whole QuickDev
					if (loc.page === "overview") return this.go(Areas.link(loc.pid, this.only), true);
					if (!Areas.APPS[this.only].includes(loc.area)) {
						const url = new URL(window.location.href);
						url.searchParams.delete("app");
						return window.location.replace(url.href);
					}
				}
				m.setProperty("/loc", loc);
				m.setProperty("/navKey", Areas.navKey(loc));
				this._setProject(loc.pid);
				const pages = this.getRootControl().byId("pages");
				try {
					let page;
					if (loc.page === "home") page = await this._shellView("Home");
					else if (loc.page === "overview") page = await this._shellView("Dashboard");
					else page = await this._container(loc.comp);
					if (pages.getCurrentPage() !== page) pages.to(page);
					const ctrl = page.getController && page.getController();
					if (ctrl && ctrl.show) ctrl.show(loc);
				} catch (e) {
					this.bus.publish("quickdev", "error", { message: e.message });
				}
				this.bus.publish("quickdev", "located", loc);
			},

			_setProject(pid) {
				const m = this.getModel("app");
				const open = m.getProperty("/project");
				if (!pid) return m.setProperty("/project", null);
				if (open && open.ID === pid) return;
				const known = (m.getProperty("/projects") || []).find((p) => p.ID === pid);
				m.setProperty("/project", known || { ID: pid, name: "…" });
				if (!known)
					this.refresh().then((home) => {
						const p = home && home.projects.find((x) => x.ID === pid);
						if (p && m.getProperty("/loc/pid") === pid) m.setProperty("/project", p);
					});
			},

			async _shellView(name) {
				if (!this._views[name]) {
					this._views[name] = this.runAsOwner(() => View.create({ type: "XML", viewName: "quickdev.view." + name, id: this.createId(name.toLowerCase()) }));
					const view = await this._views[name];
					this.getRootControl().byId("pages").addPage(view);
				}
				return this._views[name];
			},

			/** The ComponentContainer of an area component, created the first time. */
			async _container(key) {
				if (!this._containers[key]) {
					const def = Areas.COMPONENTS[key];
					const m = this.getModel("app");
					this._containers[key] = (async () => {
						m.setProperty("/areaBusy", true);
						try {
							const component = await Component.create({
								name: def.name,
								id: "qd-" + key,
								manifest: true,
								componentData: { suite: true, shell: this }
							});
							this._components[key] = component;
							const container = new ComponentContainer({ component, height: "100%", width: "100%", async: true });
							this.getRootControl().byId("pages").addPage(container);
							return container;
						} finally {
							m.setProperty("/areaBusy", false);
						}
					})();
					this._containers[key].catch(() => delete this._containers[key]);
				}
				return this._containers[key];
			},

			/** What the command palette offers from the open areas (each area component may have getCommands()). */
			areaCommands() {
				return this.loadedAreaComponents()
					.filter((c) => typeof c.getCommands === "function")
					.flatMap((c) => c.getCommands());
			},

			getContentDensityClass() {
				return Device.support.touch && Device.system.phone ? "sapUiSizeCozy" : "sapUiSizeCompact";
			}
		});
	}
);
