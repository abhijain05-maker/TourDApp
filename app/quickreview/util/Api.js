sap.ui.define([], function () {
	"use strict";

	// The calls of the QuickReview service (/odata/v4/review). Projects are created and deleted through the QuickDev
	// service (/odata/v4/tour): a project is the same thing in all QuickDev apps.
	const R = "/odata/v4/review";
	const T = "/odata/v4/tour";

	class ApiError extends Error {
		constructor(message, status) {
			super(message);
			this.status = status;
		}
	}

	async function request(url, init) {
		let res;
		try {
			res = await fetch(url, init);
		} catch (e) {
			throw new ApiError("The QuickDev server is not reachable. Is it running?", 0);
		}
		if (!res.ok) {
			let message = res.status + " " + res.statusText;
			try {
				const j = await res.json();
				message = (j && ((j.error && j.error.message) || j.error)) || message;
			} catch (e) {
				/* keep the status text */
			}
			throw new ApiError(typeof message === "string" ? message : JSON.stringify(message), res.status);
		}
		return res;
	}

	async function call(base, method, path, body) {
		const res = await request(base + path, {
			method,
			headers: body !== undefined ? { "content-type": "application/json" } : undefined,
			body: body !== undefined ? JSON.stringify(body) : undefined
		});
		return res.status === 204 ? undefined : res.json();
	}

	const fn = async (path) => {
		const r = await call(R, "GET", "/" + path);
		return r && r.value ? JSON.parse(r.value) : null;
	};
	const act = async (name, body) => {
		const r = await call(R, "POST", "/" + name, body);
		return r && typeof r.value === "string" ? JSON.parse(r.value) : r && r.value !== undefined ? r.value : r;
	};
	const id = (v) => encodeURIComponent(v);
	const str = (v) => "'" + String(v ?? "").replace(/'/g, "''") + "'";

	return {
		ApiError,
		meta: () => fn("reviewMeta()"),
		providers: async () => (await call(R, "GET", "/providers()")).value,
		overview: () => fn("overview()"),
		projectInfo: (pid) => fn("projectInfo(projectID=" + id(pid) + ")"),
		createProject: (name, description) => call(T, "POST", "/Projects", { name, description }),
		deleteProject: (pid) => call(T, "DELETE", "/Projects(" + id(pid) + ")"),
		updateProject: (pid, data) => call(T, "PATCH", "/Projects(" + id(pid) + ")", data),

		branches: (pid) => fn("branches(projectID=" + id(pid) + ")"),
		pulls: (pid, state) => fn("pulls(projectID=" + id(pid) + ",state=" + str(state || "open") + ")"),
		commits: (pid, branch) => fn("commits(projectID=" + id(pid) + ",branch=" + str(branch || "") + ")"),

		/** o: { access: "public" | "token", token, branch, folder } (branch and folder are kept when left out) */
		saveConnection: (projectID, url, provider, o) =>
			act("saveConnection", {
				projectID,
				url,
				provider,
				token: (o && o.token) || null,
				access: (o && o.access) || null,
				branch: o && o.branch !== undefined ? o.branch : null,
				folder: o && o.folder !== undefined ? o.folder : null
			}),
		checkRepository: (url, provider, access, token) => act("checkRepository", { url, provider: provider || null, access, token: token || null }),
		syncFiles: (projectID) => act("syncFiles", { projectID }),
		copyRules: (projectID, fromProjectID) => act("copyRules", { projectID, fromProjectID }),
		testConnection: (projectID) => act("testConnection", { projectID }),
		deleteConnection: (projectID) => act("deleteConnection", { projectID }),
		saveSettings: (projectID, data) => act("saveSettings", { projectID, data: JSON.stringify(data) }),

		reviews: (pid) => fn("listReviews(projectID=" + id(pid) + ")"),
		review: (rid) => fn("getReview(ID=" + id(rid) + ")"),
		reviewStatus: (rid) => fn("reviewStatus(ID=" + id(rid) + ")"),
		startReview: (body) => act("startReview", body),
		deleteReview: (ID) => act("deleteReview", { ID }),
		setFinding: (ID, state, note) => act("setFinding", { ID, state, note }),
		reportUrl: (rid, type, all) => "/quickreview/review/" + id(rid) + "/report." + type + (all ? "?all=1" : ""),

		rules: (pid) => fn(pid ? "listRules(projectID=" + id(pid) + ")" : "listRules(projectID=null)"),
		guidelines: (pid) => fn(pid ? "listGuidelines(projectID=" + id(pid) + ")" : "listGuidelines(projectID=null)"),
		saveRule: (ID, projectID, data) => act("saveRule", { ID: ID || null, projectID: projectID || null, data: JSON.stringify(data) }),
		deleteRule: (ID) => act("deleteRule", { ID }),
		setRulesEnabled: (IDs, enabled) => act("setRulesEnabled", { IDs: JSON.stringify(IDs), enabled }),
		addPack: (projectID, pack) => act("addPack", { projectID: projectID || null, pack }),
		uploadGuideline: (body) => act("uploadGuideline", body),
		saveRules: (projectID, guidelineID, rules) => act("saveRules", { projectID: projectID || null, guidelineID: guidelineID || null, rules: JSON.stringify(rules) }),
		deleteGuideline: (ID) => act("deleteGuideline", { ID })
	};
});
