sap.ui.define(["sap/ui/model/json/JSONModel", "tourd/designer/util/Format"], function (JSONModel, Format) {
	"use strict";

	// The cutover plans of the open project, shared by the Plans and Runbook tabs and the tiles of the project page.
	// It lives in the component as the model "cutover". The server decides what the phases, statuses and plan types are
	// (cutoverMeta), so a new one shows up here without a change.

	const parse = (text, fallback) => {
		try {
			return text ? JSON.parse(text) : fallback;
		} catch (e) {
			return fallback;
		}
	};

	const percent = (value) => Math.round((value || 0) * 100);

	/** "45 min", "2 h", "2 h 5 min" */
	const duration = (minutes) => {
		const m = Math.max(0, Math.round(minutes || 0));
		if (m < 60) return m + " min";
		return Math.floor(m / 60) + " h" + (m % 60 ? " " + (m % 60) + " min" : "");
	};

	const clock = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "");

	const csvCell = (v) => {
		const s = String(v == null ? "" : v);
		return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
	};

	class Cutover {
		/** @param {object} component the UI5 component (its api, bus and i18n are used) */
		constructor(component) {
			this.component = component;
			this.model = new JSONModel({
				projectId: "",
				loading: false,
				loaded: false,
				error: "",
				meta: { phases: [], statuses: [], planTypes: [], planStatuses: [], decisions: [] },
				plans: [],
				gate: null,
				tiles: { plans: 0, rehearsals: 0, nextText: "", nextHint: "", blockers: 0 },
				planId: "",
				plan: null,
				tasks: [],
				log: [],
				schedule: [],
				retro: null
			});
			this.model.setSizeLimit(5000);
		}

		get api() {
			return this.component.api;
		}

		text(key, args) {
			return this.component.getModel("i18n").getResourceBundle().getText(key, args);
		}

		get projectId() {
			return this.model.getProperty("/projectId");
		}

		/** Points the store at a project; the same project again keeps what is loaded. */
		setProject(projectId) {
			if (this.projectId === projectId) return;
			this.model.setData(Object.assign({}, this.model.getData(), { projectId, loaded: false, error: "", plans: [], gate: null, planId: "", plan: null, tasks: [], log: [], schedule: [], retro: null }));
		}

		/** Starts on a project and loads the list of its plans. */
		async open(projectId) {
			this.setProject(projectId);
			await this.refreshOverview();
		}

		/** The list of plans with their numbers, and the readiness gate. */
		async refreshOverview() {
			const id = this.projectId;
			if (!id) return;
			this.model.setProperty("/loading", true);
			this.model.setProperty("/error", "");
			try {
				if (!this.model.getProperty("/meta/phases").length) this.model.setProperty("/meta", await this.api.cutoverMeta());
				const overview = await this.api.cutoverOverview(id);
				if (id !== this.projectId) return;
				const plans = overview.plans.map((p) => this._shapePlan(p));
				const names = new Map(plans.map((p) => [p.ID, p.name]));
				plans.forEach((p) => (p.copiedFromName = names.get(p.copiedFrom) || ""));
				this.model.setProperty("/plans", plans);
				this.model.setProperty("/gate", this._shapeGate(overview.gate));
				this._tiles(plans, overview.gate);
				const planId = this.model.getProperty("/planId");
				if (planId && !plans.some((p) => p.ID === planId)) this.model.setProperty("/planId", "");
				this.model.setProperty("/loaded", true);
			} catch (e) {
				this.model.setProperty("/error", e.message);
			} finally {
				this.model.setProperty("/loading", false);
			}
		}

		/** What the tiles of the project page show. */
		_tiles(plans, gate) {
			const next = plans
				.filter((p) => p.plannedStart && p.status !== "done" && p.status !== "cancelled")
				.sort((a, b) => new Date(a.plannedStart) - new Date(b.plannedStart))
				.find((p) => new Date(p.plannedStart).getTime() > Date.now() - 86400000);
			this.model.setProperty("/tiles", {
				plans: plans.length,
				rehearsals: plans.filter((p) => p.type === "rehearsal" && p.status === "done").length,
				nextText: next ? clock(next.plannedStart) : this.text("coNoDate"),
				nextHint: next ? next.name : this.text("coNoDateHint"),
				blockers: gate ? gate.blockerCount : 0
			});
		}

		_shapeGate(g) {
			if (!g) return null;
			return Object.assign({}, g, {
				state: g.state === "go" ? "Success" : g.state === "nogo" ? "Warning" : "Information",
				kind: g.state,
				text: g.state === "go" ? this.text("coGateGo", [g.total]) : g.state === "nogo" ? this.text("coGateNoGo", [g.blockerCount]) : this.text("coGateUnknown"),
				titles: (g.blockers || []).map((b) => b.title).join(", ")
			});
		}

		_shapePlan(entry) {
			const meta = this.model.getProperty("/meta");
			const plan = entry.plan;
			const type = meta.planTypes.find((t) => t.id === plan.type) || { label: plan.type, icon: "sap-icon://calendar" };
			const status = meta.planStatuses.find((s) => s.id === plan.status) || { label: plan.status, state: "None", icon: "" };
			const decision = meta.decisions.find((d) => d.id === plan.decision);
			const s = entry.summary;
			return {
				ID: plan.ID,
				name: plan.name,
				type: plan.type,
				typeLabel: type.label,
				typeIcon: type.icon,
				landscape: plan.landscape || "",
				plannedStart: plan.plannedStart || "",
				plannedText: plan.plannedStart ? clock(plan.plannedStart) : this.text("coNoDate"),
				plannedEndText: entry.plannedEnd ? clock(entry.plannedEnd) : "",
				status: plan.status,
				statusText: status.label,
				statusState: status.state,
				statusIcon: status.icon,
				isDraft: plan.status === "draft",
				isRunning: plan.status === "running",
				isClosed: plan.status === "done" || plan.status === "cancelled",
				decision: plan.decision || "",
				decisionText: decision ? decision.label : "",
				decisionState: decision ? decision.state : "None",
				decisionIcon: decision ? decision.icon : "",
				decisionNote: plan.decisionNote || "",
				decidedText: plan.decidedAt ? this.text("coDecidedAt", [Format.date(plan.decidedAt)]) + (plan.decidedBy && plan.decidedBy !== "anonymous" ? " · " + plan.decidedBy : "") : "",
				note: plan.note || "",
				copiedFrom: plan.copiedFrom || "",
				copiedFromName: "",
				summary: s,
				progress: s.progress,
				percent: percent(s.progress),
				doneText: this.text("coTasksDone", [s.done + s.skipped, s.total]),
				totalMinutes: entry.totalMinutes,
				durationText: entry.totalMinutes ? duration(entry.totalMinutes) : this.text("coNoTime"),
				actualText: entry.actualMinutes != null ? duration(entry.actualMinutes) : "",
				actualMinutes: entry.actualMinutes,
				startedAt: plan.startedAt || "",
				finishedAt: plan.finishedAt || "",
				scheduleError: entry.scheduleError || "",
				timeText: [entry.totalMinutes ? this.text("coTimePlanned", [duration(entry.totalMinutes)]) : this.text("coNoTime"), entry.plannedEnd ? this.text("coTimeEnds", [clock(entry.plannedEnd)]) : "", entry.actualMinutes != null ? this.text("coTimeActual", [duration(entry.actualMinutes)]) : ""].filter(Boolean).join(" · "),
				line: [plan.landscape, plan.plannedStart ? clock(plan.plannedStart) : this.text("coNoDate"), entry.totalMinutes ? duration(entry.totalMinutes) : ""].filter(Boolean).join(" · "),
				hasTasks: s.total > 0,
				blocked: s.blocked,
				createdAt: plan.createdAt
			};
		}

		// ---- one plan ----

		/** Opens a plan: its numbers, schedule, tasks and log. */
		async selectPlan(planId) {
			this.model.setProperty("/planId", planId || "");
			if (!planId) {
				this.model.setProperty("/plan", null);
				this.model.setProperty("/tasks", []);
				this.model.setProperty("/log", []);
				return;
			}
			await this.loadPlan();
		}

		/** The newest plan when none is open (a running one first). */
		async ensurePlan() {
			if (this.model.getProperty("/planId")) {
				if (!this.model.getProperty("/plan")) await this.loadPlan();
				return;
			}
			const plans = this.model.getProperty("/plans");
			const pick = plans.find((p) => p.isRunning) || plans[0];
			if (pick) await this.selectPlan(pick.ID);
		}

		async loadPlan() {
			const id = this.model.getProperty("/planId");
			if (!id) return;
			this.model.setProperty("/loading", true);
			try {
				const [report, rows, log] = await Promise.all([this.api.cutoverPlan(id), this.api.cutoverTasks(id), this.api.cutoverLog(id)]);
				if (id !== this.model.getProperty("/planId")) return;
				const plan = this._shapePlan(report);
				const names = new Map(this.model.getProperty("/plans").map((p) => [p.ID, p.name]));
				plan.copiedFromName = names.get(plan.copiedFrom) || "";
				plan.gate = this._shapeGate(report.gate);
				this.model.setProperty("/plan", plan);
				this.model.setProperty("/schedule", report.schedule);
				this.model.setProperty("/retro", this._shapeRetro(report.retrospective));
				this.model.setProperty("/tasks", this._shapeTasks(rows, report.schedule, plan));
				this.model.setProperty("/log", log.map((l) => ({ ID: l.ID, text: l.text, when: Format.date(l.createdAt), ago: Format.ago(l.createdAt), by: l.createdBy && l.createdBy !== "anonymous" ? l.createdBy : "", taskID: l.taskID })));
			} catch (e) {
				this.model.setProperty("/error", e.message);
			} finally {
				this.model.setProperty("/loading", false);
			}
		}

		_shapeTasks(rows, schedule, plan) {
			const meta = this.model.getProperty("/meta");
			const phases = new Map(meta.phases.map((p) => [p.id, p]));
			const statuses = new Map(meta.statuses.map((s) => [s.id, s]));
			const times = new Map((schedule || []).map((s) => [s.ID, s]));
			const start = plan.plannedStart ? new Date(plan.plannedStart).getTime() : null;
			const tasks = rows.map((r) => {
				const phase = phases.get(r.phase) || { label: r.phase, icon: "sap-icon://task", order: 99 };
				const st = statuses.get(r.status) || statuses.get("planned") || { label: r.status, state: "None", icon: "" };
				const t = times.get(r.ID);
				const deps = parse(r.dependsOn, null);
				const actual = r.startedAt && r.finishedAt ? Math.max(0, Math.round((new Date(r.finishedAt) - new Date(r.startedAt)) / 60000)) : null;
				const clockText = t ? (start != null ? clock(new Date(start + t.startMin * 60000).toISOString()) : "T+" + Math.floor(t.startMin / 60) + ":" + String(t.startMin % 60).padStart(2, "0")) : "";
				return {
					ID: r.ID,
					seq: r.seq || 0,
					phase: r.phase,
					phaseLabel: phase.label,
					phaseIcon: phase.icon,
					phaseOrder: phase.order,
					offPlan: !!phase.offPlan,
					title: r.title,
					detail: r.detail || "",
					rollback: r.rollback || "",
					owner: r.owner || "",
					plannedMinutes: r.plannedMinutes == null ? 10 : r.plannedMinutes,
					durationText: duration(r.plannedMinutes),
					dependsOn: deps,
					afterPrevious: deps === null,
					deps: deps || [],
					status: r.status,
					statusText: st.label,
					statusState: st.state,
					statusIcon: st.icon,
					note: r.note || "",
					startedAt: r.startedAt || "",
					finishedAt: r.finishedAt || "",
					startedText: r.startedAt ? Format.date(r.startedAt) : "",
					finishedText: r.finishedAt ? Format.date(r.finishedAt) : "",
					actualMinutes: actual,
					actualText: actual != null ? duration(actual) : "",
					overrun: actual != null && r.plannedMinutes != null && actual > r.plannedMinutes,
					origin: r.origin,
					generated: r.origin === "generated",
					stale: !!r.stale,
					edited: !!r.edited,
					startMin: t ? t.startMin : null,
					endMin: t ? t.endMin : null,
					critical: !!(t && t.critical),
					clockText,
					metaText: [r.owner, t ? clockText : "", duration(r.plannedMinutes)].filter(Boolean).join(" · "),
					search: [r.title, r.detail, r.owner, r.note].join(" ").toLowerCase()
				};
			});
			// when every task is on the critical path (a plain sequence), saying so tells nothing
			const scheduled = tasks.filter((t) => t.startMin != null);
			if (scheduled.length && scheduled.every((t) => t.critical)) scheduled.forEach((t) => (t.critical = false));
			// the runbook order: by phase, then seq; the number is the place in the runbook
			tasks.sort((a, b) => a.phaseOrder - b.phaseOrder || a.seq - b.seq);
			tasks.forEach((t, i) => (t.number = i + 1));
			return tasks;
		}

		// ---- the retrospective of a run ----

		/** The parts of a reading (the rules' or an AI's), ready for lists on the screen. */
		_retroBlock(x) {
			const list = (a) => (a || []).map((text) => ({ text }));
			return {
				summary: x.summary || "",
				wentWell: list(x.wentWell),
				hasWentWell: (x.wentWell || []).length > 0,
				problems: (x.problems || []).map((p, i) => ({ n: i + 1, title: p.title, what: p.what, suggestion: p.suggestion })),
				hasProblems: (x.problems || []).length > 0,
				changes: list(x.changes),
				hasChanges: (x.changes || []).length > 0,
				risks: list(x.risks),
				hasRisks: (x.risks || []).length > 0
			};
		}

		_shapeRetro(r) {
			if (!r || !r.facts) return null;
			const f = r.facts;
			const c = f.counts;
			return {
				meta: this.text("coRetroMeta", [Format.ago(r.at), r.ai ? r.generator : this.text("coRetroNumbersOnly")]),
				hasAi: !!r.ai,
				aiError: r.aiError || "",
				plannedText: f.plannedMinutes ? duration(f.plannedMinutes) : this.text("coNoTime"),
				actualText: f.actualMinutes == null ? this.text("coRetroNotFinished") : duration(f.actualMinutes),
				deltaText: f.deltaMinutes == null || !f.plannedMinutes ? "" : (f.deltaMinutes >= 0 ? "+" : "-") + duration(Math.abs(f.deltaMinutes)),
				late: f.deltaMinutes != null && f.deltaMinutes > 0,
				countsText: this.text("coRetroCounts", [c.done, c.total, c.blocked, c.skipped]),
				overruns: f.overruns.map((o) => ({ title: o.title, owner: o.owner, critical: o.critical, line: this.text("coRetroOverrun", [duration(o.planned), duration(o.actual), "+" + duration(o.delta)]) })),
				hasOverruns: f.overruns.length > 0,
				blocked: f.blocked.map((b) => ({ title: b.title, line: [b.now === "blocked" ? this.text("coRetroStillBlocked") : this.text("coRetroWasBlocked", [b.times]), b.note].filter(Boolean).join(" · ") })),
				hasBlocked: f.blocked.length > 0,
				added: f.added.map((a) => ({ text: a.title })),
				hasAdded: f.added.length > 0,
				canCopy: f.changed.length > 0 || f.added.length > 0,
				rules: this._retroBlock(r.rules),
				ai: r.ai ? this._retroBlock(r.ai) : null
			};
		}

		/** Makes the retrospective of the open plan: from the numbers, and with a provider also an AI's reading. */
		async runRetro(planID, provider) {
			const r = await this.api.runCutoverRetrospective(planID, provider || undefined);
			this.model.setProperty("/retro", this._shapeRetro(r));
			// the log has a new entry and the list knows there is a retrospective
			await this._changed();
			return this.model.getProperty("/retro");
		}

		// ---- the runbook from a spreadsheet ----

		/** What a file would make; nothing is written. */
		previewImport(args) {
			return this.api.previewCutoverImport(Object.assign({ projectID: this.projectId }, args));
		}

		async importRunbook(args) {
			const row = await this.api.importCutoverRunbook(Object.assign({ projectID: this.projectId }, args));
			await this.refreshOverview();
			await this.selectPlan(row.ID);
			this.component.bus.publish("tourd", "changed", { what: "cutover" });
			return row;
		}

		// ---- changes: every one reloads what it touched ----

		async _changed(plan = true) {
			await this.refreshOverview();
			if (plan && this.model.getProperty("/planId")) await this.loadPlan();
			this.component.bus.publish("tourd", "changed", { what: "cutover" });
		}

		/** @param {{name: string, type: string, landscape: string, plannedStart: string, copyFrom: string, useActuals: boolean, fromReadiness: boolean}} args */
		async createPlan(args) {
			const row = await this.api.createCutoverPlan(Object.assign({ projectID: this.projectId }, args));
			await this.refreshOverview();
			await this.selectPlan(row.ID);
			this.component.bus.publish("tourd", "changed", { what: "cutover" });
			return row;
		}

		async updatePlan(planID, patch) {
			const row = await this.api.updateCutoverPlan(Object.assign({ planID }, patch));
			await this._changed();
			return row;
		}

		async setPlanStatus(planID, status) {
			await this.api.setCutoverPlanStatus(planID, status);
			await this._changed();
		}

		async decide(planID, decision, note) {
			await this.api.decideCutover(planID, decision, note);
			await this._changed();
		}

		async deletePlan(planID) {
			await this.api.deleteCutoverPlan(planID);
			if (this.model.getProperty("/planId") === planID) await this.selectPlan("");
			await this._changed();
		}

		async draft(planID) {
			const result = await this.api.draftCutoverTasks(planID);
			await this._changed();
			return result;
		}

		async addTask(planID, phase, title) {
			const row = await this.api.addCutoverTask(planID, phase, title);
			await this._changed();
			return row;
		}

		async updateTask(taskID, patch) {
			const row = await this.api.updateCutoverTask(Object.assign({ taskID }, patch));
			await this._changed();
			return row;
		}

		async moveTask(taskID, delta) {
			const moved = await this.api.moveCutoverTask(taskID, delta);
			if (moved) await this._changed();
			return moved;
		}

		async deleteTask(taskID) {
			await this.api.deleteCutoverTask(taskID);
			await this._changed();
		}

		// ---- the runbook as a file ----

		/** One row per task, for Excel. */
		toCsv() {
			const tasks = this.model.getProperty("/tasks");
			const byId = new Map(tasks.map((t) => [t.ID, t]));
			const head = ["No", "Phase", "Task", "Owner", "Planned start", "Minutes", "Waits for", "Status", "Started", "Finished", "Steps", "Rollback", "Note"];
			const rows = tasks.map((t) => [
				t.number,
				t.phaseLabel,
				t.title,
				t.owner,
				t.clockText,
				t.plannedMinutes,
				t.afterPrevious ? "previous task" : t.deps.map((d) => (byId.get(d) ? "#" + byId.get(d).number : "")).filter(Boolean).join(" "),
				t.statusText,
				t.startedText,
				t.finishedText,
				t.detail,
				t.rollback,
				t.note
			]);
			// the byte order mark makes Excel read the file as UTF-8
			return "﻿" + [head].concat(rows).map((r) => r.map(csvCell).join(";")).join("\r\n") + "\r\n";
		}

		/** The runbook as a document to print or paste. */
		toMarkdown() {
			const plan = this.model.getProperty("/plan");
			const tasks = this.model.getProperty("/tasks");
			const phases = this.model.getProperty("/meta/phases");
			const out = ["# " + plan.name, ""];
			out.push([plan.typeLabel, plan.landscape && this.text("coMdTarget", [plan.landscape]), plan.plannedStart && this.text("coMdStart", [plan.plannedText]), plan.totalMinutes && this.text("coMdPlanned", [plan.durationText])].filter(Boolean).join(" · "), "");
			for (const phase of phases) {
				const list = tasks.filter((t) => t.phase === phase.id);
				if (!list.length) continue;
				out.push("## " + phase.label, "");
				if (phase.offPlan) out.push("_" + phase.description + "_", "");
				for (const t of list) {
					out.push("- [" + (t.status === "done" ? "x" : " ") + "] **" + t.number + ". " + t.title + "**" + (t.owner ? " (" + t.owner + ")" : "") + " · " + (t.clockText ? t.clockText + " · " : "") + t.durationText);
					if (t.detail) out.push(...t.detail.split("\n").map((l) => "  " + l));
					if (t.rollback) out.push("  " + this.text("coMdRollback") + ": " + t.rollback);
					if (t.note) out.push("  " + this.text("coMdNote") + ": " + t.note);
				}
				out.push("");
			}
			return out.join("\n");
		}
	}

	return Cutover;
});
