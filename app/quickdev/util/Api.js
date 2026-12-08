sap.ui.define([], function () {
	"use strict";

	// Calls of the shell: the QuickDev service (/odata/v4/quickdev) and the projects of the tour service.
	const BASE = "/odata/v4/quickdev";

	async function call(url, options = {}) {
		const res = await fetch(url, { credentials: "same-origin", ...options, headers: { Accept: "application/json", ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) } });
		const text = await res.text();
		let body = null;
		try {
			body = text ? JSON.parse(text) : null;
		} catch (e) {
			/* not JSON */
		}
		if (!res.ok) {
			const msg = (body && body.error && body.error.message) || `${res.status} ${res.statusText}`;
			const err = new Error(msg);
			err.status = res.status;
			throw err;
		}
		return body;
	}

	const fn = async (name, params = {}) => {
		const args = Object.entries(params)
			.map(([k, v]) => `${k}=${v === null ? "null" : typeof v === "string" && !/^[0-9a-f-]{36}$/i.test(v) ? `'${encodeURIComponent(v.replace(/'/g, "''"))}'` : encodeURIComponent(v)}`)
			.join(",");
		const body = await call(`${BASE}/${name}(${args})`);
		return body && typeof body.value === "string" ? JSON.parse(body.value) : body && body.value;
	};
	const act = async (name, data) => {
		const body = await call(`${BASE}/${name}`, { method: "POST", body: JSON.stringify(data) });
		return body && typeof body.value === "string" ? JSON.parse(body.value) : body && body.value;
	};

	// the project's Git repository and guidelines (ReviewService)
	const R = "/odata/v4/review";
	const ract = async (name, data) => {
		const body = await call(`${R}/${name}`, { method: "POST", body: JSON.stringify(data) });
		return body && typeof body.value === "string" ? JSON.parse(body.value) : body && body.value;
	};
	const rfn = async (path) => {
		const body = await call(`${R}/${path}`);
		return body && typeof body.value === "string" ? JSON.parse(body.value) : body && body.value;
	};

	return {
		checkRepository: (url, access, token) => ract("checkRepository", { url, provider: null, access, token: token || null }),
		saveConnection: (projectID, o) => ract("saveConnection", { projectID, url: o.url, provider: null, access: o.access, token: o.token || null, branch: o.branch || "", folder: o.folder || "" }),
		syncFiles: (projectID) => ract("syncFiles", { projectID }),
		repository: (projectID) => rfn(`projectInfo(projectID=${projectID})`),
		reviewMeta: () => rfn("reviewMeta()"),
		addPack: (projectID, pack) => ract("addPack", { projectID, pack }),
		copyRules: (projectID, fromProjectID) => ract("copyRules", { projectID, fromProjectID }),
		gitJob: (projectID) => rfn(`gitJob(projectID=${projectID})`),
		home: () => fn("home"),
		dashboard: (projectID) => fn("dashboard", { projectID }),
		skipStep: (projectID, step, skip) => act("skipStep", { projectID, step, skip: !!skip }),
		ai: () => fn("ai"),
		agent: (input) => act("agent", { input: JSON.stringify(input) }),
		agentConfirm: (input) => act("agentConfirm", { input: JSON.stringify(input) }),
		agentStatus: (job) => fn("agentStatus", { job }),
		agentStop: (job) => call(`${BASE}/agentStop`, { method: "POST", body: JSON.stringify({ job }) }),
		createProject: (name, description) => call("/odata/v4/tour/Projects", { method: "POST", body: JSON.stringify({ name, description: description || null }) }),
		updateProject: (id, data) => call(`/odata/v4/tour/Projects(${id})`, { method: "PATCH", body: JSON.stringify(data) }),
		deleteProject: (id) => call(`/odata/v4/tour/Projects(${id})`, { method: "DELETE" })
	};
});
