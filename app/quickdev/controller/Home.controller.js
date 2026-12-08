sap.ui.define(["quickdev/controller/BaseController", "qd/util/Format", "qd/util/Icons", "sap/ui/model/json/JSONModel", "quickdev/util/Areas"], function (BaseController, Format, Icons, JSONModel, Areas) {
	"use strict";

	const esc = Format.escape;

	// The home page: every project with the state of each area (Design, Testing, Review, Go-live), and what needs attention.
	return BaseController.extend("quickdev.controller.Home", {
		onInit() {
			this.initViewModel({ heroHtml: "", gridHtml: "", query: "", filter: "all" });
			this.shell().bus.subscribe("quickdev", "refreshed", () => this._render());
			this.appModel().bindProperty("/ai").attachChange(() => this._render());
			// the cards and buttons are HTML: their clicks are caught on the view
			this.getView().addEventDelegate({
				onclick: (e) => this._click(e),
				onsapenter: (e) => this._click(e)
			});
		},

		show(loc) {
			this.shell().refresh();
			this._render();
			if (loc.query && loc.query.new) {
				this.go("", true);
				this.onNewProject();
			}
		},

		onSearch() {
			this._render();
		},

		onFilter() {
			this._render();
		},

		_click(e) {
			const el = e.target.closest("[data-go],[data-ask],[data-new]");
			if (!el) return;
			e.preventDefault();
			if (el.dataset.new !== undefined) return this.onNewProject();
			if (el.dataset.ask) return this.getOwnerComponent().getRootControl().getController().ask(el.dataset.ask);
			this.go(el.dataset.go);
		},

		_greeting() {
			const h = new Date().getHours();
			return this.text(h < 12 ? "goodMorning" : h < 18 ? "goodAfternoon" : "goodEvening");
		},

		_render() {
			const home = this.appModel().getProperty("/home");
			if (!home) return;
			const vm = this.viewModel();
			const t = home.totals || {};
			const projects = home.projects || [];
			const ai = home.ai || {};
			const stat = (n, label, sub, cls, go) =>
				`<a class="qdKpi ${cls || ""}" ${go ? `data-go="${esc(go)}" href="#/${esc(go)}"` : ""}><div class="qdKpiN">${esc(String(n))}</div><div class="qdKpiL">${esc(label)}</div><div class="qdKpiS">${esc(sub)}</div></a>`;
			const asks = [this.text("askStatus"), this.text("askReview"), this.text("askNewProject")];
			const only = this.shell().only;
			if (only)
				vm.setProperty(
					"/heroHtml",
					`<div class="qdHomeTop"><h1 class="qdHeroTitle">${esc(this.text(Areas.byKey[only].text))}</h1><p class="qdHeroLead">${esc(this.text("appHomeLead"))}</p></div>`
				);
			else vm.setProperty(
				"/heroHtml",
				`<div class="qdHero">
					<div class="qdHeroMain">
						<div class="qdEyebrowHtml">${esc(this._greeting())}</div>
						<h1 class="qdHeroTitle">${esc(this.text("homeTitle"))}</h1>
						<p class="qdHeroLead">${esc(this.text("homeLead"))}</p>
						<button class="qdAskBox" type="button" data-ask="${esc(this.text("askStatus"))}">${Icons.html("ai", "qdAskIcon")}<span>${esc(this.text("askPlaceholder"))}</span><kbd class="qdKbd">Ctrl J</kbd></button>
						<div class="qdAskChips">${asks.map((a) => `<button type="button" class="qdAskChip" data-ask="${esc(a)}">${esc(a)}</button>`).join("")}</div>
					</div>
					<div class="qdHeroFlow">
						${["spec", "design", "review", "testing", "golive"]
							.map(
								(k, i) =>
									`<div class="qdFlowStep qdFlow-${k}"><span class="qdFlowNo">${i + 1}</span>${Icons.html(
										{ spec: "document-text", design: "learning-assistant", testing: "lab", review: "inspection", golive: "flight" }[k],
										"qdFlowIcon"
									)}<div><div class="qdFlowTitle">${esc(this.text("area" + { spec: "Spec", design: "Design", testing: "Testing", review: "Review", golive: "GoLive" }[k]))}</div><div class="qdFlowText">${esc(
										this.text("flow" + { spec: "Spec", design: "Design", testing: "Testing", review: "Review", golive: "GoLive" }[k])
									)}</div></div></div>`
							)
							.join("")}
					</div>
				</div>
				<div class="qdKpis">
					${stat(t.projects || 0, this.text("kpiProjects"), this.text("kpiProjectsSub"), "qdKpiAccent")}
					${stat(t.failing || 0, this.text("kpiFailing"), this.text("kpiFailingSub"), t.failing ? "qdKpiBad" : "")}
					${stat(t.reviews || 0, this.text("kpiReviews"), this.text("kpiReviewsSub"), "")}
					${stat(t.upcoming || 0, this.text("kpiGoLive"), this.text("kpiGoLiveSub"), "")}
					${stat(ai.ai ? ai.label : this.text("aiOff"), this.text("kpiAi"), ai.ai ? this.text("kpiAiOnSub") : this.text("kpiAiOffSub"), ai.ai ? "qdKpiOk" : "qdKpiMuted")}
				</div>`.replace(/^/, '<div class="qdHomeTop">') + "</div>"
			);

			const query = String(vm.getProperty("/query") || "").toLowerCase();
			const filter = vm.getProperty("/filter");
			const shown = projects.filter(
				(p) => (!query || (p.name + " " + p.description + " " + p.appId).toLowerCase().includes(query)) && (filter !== "attention" || p.health === "bad" || p.health === "warn")
			);
			const cards = shown.map((p) => this._card(p)).join("");
			const add = `<a class="qdProjCard qdProjNew" data-new href="#/">${Icons.html("add", "qdProjNewIcon")}<div class="qdProjNewTitle">${esc(this.text("newProject"))}</div><div class="qdProjNewText">${esc(
				this.text("newProjectCard")
			)}</div></a>`;
			vm.setProperty(
				"/gridHtml",
				`<div class="qdProjGrid">${cards}${!query && filter === "all" ? add : ""}${!shown.length && (query || filter !== "all") ? `<div class="qdEmptyLine">${esc(this.text("noMatch"))}</div>` : ""}</div>`
			);
		},

		_card(p) {
			const only = this.shell().only;
			const go = only ? Areas.link(p.ID, only) : `p/${p.ID}`;
			const pill = (area, icon, value, label, state, link) =>
				only && Areas.byKey[only].text !== area ? "" : `<a class="qdPill qdPill-${state}" data-go="${esc(link)}" href="#/${esc(link)}" title="${esc(this.text(area))}">${Icons.html(icon, "qdPillIcon")}<span class="qdPillV">${esc(
					String(value)
				)}</span><span class="qdPillL">${esc(label)}</span></a>`;
			const d = p.design;
			const sp = p.spec || { documents: 0 };
			const specState = !sp.documents ? "none" : sp.final === sp.documents ? "ok" : "work";
			const t = p.testing;
			const r = p.review;
			const g = p.golive;
			const designState = d.tours || d.help ? "ok" : d.recordings ? "work" : "none";
			const testState = !t.cases ? "none" : t.failing ? "bad" : t.passRate === 100 ? "ok" : "work";
			const reviewState = !r.reviews ? "none" : r.running ? "work" : r.last && r.last.gate === "fail" ? "bad" : "ok";
			const goState = !g.plans && !g.readiness.total ? "none" : g.readiness.broken ? "bad" : g.readiness.percent === 100 ? "ok" : "work";
			const next = g.next && g.next.plannedStart ? `${this.text("nextGoLive")}: ${esc(g.next.name)} · ${esc(Format.date(g.next.plannedStart))}` : "";
			return `<div class="qdProjCard qdHealth-${p.health}" data-go="${esc(go)}" role="link" tabindex="0">
				<div class="qdProjHead">
					<span class="qdProjAvatar" style="--h:${Format.hue(p.name)}">${esc(Format.initials(p.name))}</span>
					<div class="qdProjName"><div class="qdProjTitle">${esc(p.name)}</div><div class="qdProjSub">${esc(p.appId || p.description || this.text("noDescription"))}</div></div>
					<span class="qdStage" title="${esc(this.text("stageTooltip"))}">${esc(this.text("stage_" + p.stage))}</span>
				</div>
				<div class="qdPills">
					${pill("areaSpec", "document-text", sp.documents, this.text("pillSpecs"), specState, `p/${p.ID}/spec`)}
					${pill("areaDesign", "learning-assistant", d.tours + d.help, this.text("pillDesign"), designState, `p/${p.ID}/design`)}
					${pill("areaTesting", "lab", t.cases ? t.passRate + "%" : 0, t.cases ? this.text("pillPass") : this.text("pillCases"), testState, `p/${p.ID}/test`)}
					${pill("areaReview", "inspection", r.reviews, r.last ? (r.last.gate === "fail" ? this.text("pillChanges") : this.text("pillPassed")) : this.text("pillReviews"), reviewState, `p/${p.ID}/review`)}
					${pill("areaGoLive", "flight", g.readiness.total ? g.readiness.percent + "%" : g.plans, g.readiness.total ? this.text("pillReady") : this.text("pillPlans"), goState, `p/${p.ID}/golive`)}
				</div>
				<div class="qdProjFoot"><span>${next || esc(this.text("changedAgo", [Format.ago(p.modifiedAt)]))}</span><span class="qdProjOpen">${esc(this.text("open"))} ${Icons.html("navigation-right-arrow")}</span></div>
			</div>`;
		},

		// ------------------------------------------------------------ new project (three steps: app, code, guidelines)

		async onNewProject() {
			const dialog = await this.fragment("NewProject");
			if (!dialog.getModel("np")) {
				dialog.setModel(new JSONModel({}), "np");
				dialog.getModel("np").bindProperty("/name").attachChange(() => this._wizardState());
			}
			const np = dialog.getModel("np");
			const others = (this.appModel().getProperty("/projects") || []).map((p) => ({ ID: p.ID, name: p.name }));
			np.setData({
				step: 1,
				name: "",
				description: "",
				source: "git",
				url: "",
				access: "public",
				token: "",
				repo: null,
				repoHtml: "",
				branch: "",
				folder: "",
				packs: [],
				others: others.length ? [{ ID: "", name: this.text("npCopyNone") }].concat(others) : [],
				copyFrom: "",
				busy: false,
				error: "",
				canNext: false,
				stepsHtml: ""
			});
			this._wizardState();
			dialog.open();
			// the rule packs (security, CAP, UI5, JavaScript): security is on by default
			this.shell()
				.api.reviewMeta()
				.then((meta) => np.setProperty("/packs", (meta.packs || []).map((p) => ({ id: p.id, label: `${p.label} (${p.rules})`, description: p.description, selected: p.id === "security" }))))
				.catch(() => {});
		},

		_np() {
			return this.byId("newProjectDialog").getModel("np");
		},

		_wizardState() {
			const np = this._np();
			const d = np.getData();
			const can = d.step === 1 ? !!(d.name && d.name.trim()) : d.step === 2 ? d.source !== "git" || !!d.repo : true;
			np.setProperty("/canNext", can);
			const titles = [this.text("npStep1"), this.text("npStep2"), this.text("npStep3")];
			np.setProperty(
				"/stepsHtml",
				`<ol class="qdWzSteps">${titles
					.map((t, i) => `<li class="qdWzStep${i + 1 < d.step ? " qdWzDone" : i + 1 === d.step ? " qdWzNow" : ""}"><span class="qdWzNo">${i + 1 < d.step ? "✓" : i + 1}</span><span class="qdWzText">${esc(t)}</span></li>`)
					.join('<li class="qdWzLine" aria-hidden="true"></li>')}</ol>`
			);
		},

		onWizardNext() {
			const np = this._np();
			if (!np.getProperty("/canNext")) return;
			np.setProperty("/error", "");
			np.setProperty("/step", np.getProperty("/step") + 1);
			this._wizardState();
			// a name that looks like nothing yet: the repository name is a good one
			setTimeout(() => {
				const step = np.getProperty("/step");
				const target = step === 2 ? (np.getProperty("/source") === "git" ? "npUrl" : null) : null;
				if (target) this.byId(target).focus();
			}, 50);
		},

		onWizardBack() {
			const np = this._np();
			np.setProperty("/error", "");
			np.setProperty("/step", Math.max(1, np.getProperty("/step") - 1));
			this._wizardState();
		},

		onSourceChange() {
			this._wizardState();
		},

		/** The address or the token changed: the repository has to be checked again. */
		onRepoEdited() {
			const np = this._np();
			if (np.getProperty("/repo")) {
				np.setProperty("/repo", null);
				np.setProperty("/repoHtml", "");
			}
			this._wizardState();
		},

		async onCheckRepo() {
			const np = this._np();
			const d = np.getData();
			if (!d.url || (d.access === "token" && !d.token)) return;
			np.setProperty("/busy", true);
			np.setProperty("/error", "");
			try {
				const r = await this.shell().api.checkRepository(d.url.trim(), d.access, d.token.trim());
				np.setProperty("/repo", r);
				np.setProperty("/branch", r.defaultBranch || "");
				np.setProperty(
					"/repoHtml",
					`<div class="qdRepoOk">${Icons.html(r.provider === "azure" ? "cloud" : "source-code", "qdRepoOkIcon")}<div><div class="qdRepoOkName">${esc(r.name)}</div><div class="qdRepoOkMeta">${esc(
						this.text("npRepoFound", [r.private ? this.text("npPrivateWord") : this.text("npPublicWord"), r.defaultBranch || "—", (r.branches || []).length])
					)}</div></div>${Icons.html("sys-enter-2", "qdRepoOkCheck")}</div>`
				);
			} catch (e) {
				np.setProperty("/error", e.message);
			} finally {
				np.setProperty("/busy", false);
				this._wizardState();
			}
		},

		async onCreateProject() {
			const np = this._np();
			const d = np.getData();
			if (!d.name || !d.name.trim()) return;
			const api = this.shell().api;
			np.setProperty("/busy", true);
			np.setProperty("/error", "");
			let p;
			try {
				p = await api.createProject(d.name.trim(), d.description.trim());
			} catch (e) {
				np.setProperty("/error", e.message);
				np.setProperty("/busy", false);
				return;
			}
			// the project exists: what follows may fail on its own without losing it
			const problems = [];
			if (d.source === "git" && d.repo) {
				try {
					await api.saveConnection(p.ID, { url: d.url.trim(), access: d.access, token: d.token.trim(), branch: d.branch && d.branch !== d.repo.defaultBranch ? d.branch.trim() : "", folder: d.folder.trim() });
					await api.syncFiles(p.ID);
				} catch (e) {
					problems.push(this.text("npRepoFailed", [e.message]));
				}
			}
			for (const pack of d.packs.filter((x) => x.selected)) {
				try {
					await api.addPack(p.ID, pack.id);
				} catch (e) {
					problems.push(e.message);
				}
			}
			if (d.copyFrom) {
				try {
					await api.copyRules(p.ID, d.copyFrom);
				} catch (e) {
					problems.push(e.message);
				}
			}
			np.setProperty("/busy", false);
			this.byId("newProjectDialog").close();
			await this.shell().refresh();
			if (problems.length) this.toast(problems.join(" · "));
			else this.toast(this.text(d.source === "git" ? "projectCreatedGit" : "projectCreated", [p.name]));
			// where the work goes on: the dashboard (it follows the files coming from Git), the upload, or the settings
			this.go(problems.length && d.source === "git" ? `p/${p.ID}/settings` : d.source === "upload" ? `p/${p.ID}/files` : `p/${p.ID}`);
		},

		onNewProjectClosed() {
			const np = this._np();
			// the token is not kept in the browser longer than needed
			if (np) np.setProperty("/token", "");
		},

		onCancelProject() {
			this.byId("newProjectDialog").close();
		}
	});
});
