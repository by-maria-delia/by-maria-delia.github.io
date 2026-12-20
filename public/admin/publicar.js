/*
 * Pagina "Publicar" del CMS (CMS.registerCustomPage, Sveltia 5.x).
 *
 * Muestra la lista de cambios que estan en `preview` y todavia no estan en
 * `main` (el diff neto de archivos), con un boton "Descartar" por cambio que
 * deja ese archivo como esta en `main`, y un boton que dispara el workflow
 * `promote.yml`. Ese workflow hace fast-forward de `main` a `preview` y
 * dispara `deploy.yml`, que publica el sitio. Despues de publicar, la pagina
 * sigue los runs de GitHub Actions hasta que el deploy termina.
 *
 * Sveltia no tiene una API para obtener el token del usuario, asi que lo
 * leemos de `localStorage["sveltia-cms.user"]`, donde Sveltia lo guarda.
 */
(() => {
	"use strict";

	const REPO = "by-maria-delia/by-maria-delia.github.io";
	const API = `https://api.github.com/repos/${REPO}`;
	const LIVE_URL = "https://by-maria-delia.github.io/";
	const STAGING_URL = "https://maria-delia-preview.netlify.app/";

	const POLL_MS = 8000;
	const MAX_WATCH_MS = 5 * 60 * 1000;
	const CLOCK_SKEW_MS = 60000;
	// Guarda el momento en que se publico, para seguir el deploy si la editora
	// sale de la pagina y vuelve.
	const PUBLISHED_AT_KEY = "maria-delia.publishedAt";

	const { useState, useEffect, useCallback } = CMS.React;
	const html = window.html;

	// --- GitHub ---------------------------------------------------------------
	function getToken() {
		try {
			const user = JSON.parse(localStorage.getItem("sveltia-cms.user") || "null");
			return (user && (user.token || user.access_token)) || null;
		} catch {
			return null;
		}
	}

	async function github(path, options = {}) {
		const token = getToken();
		const headers = {
			Accept: "application/vnd.github+json",
			"X-GitHub-Api-Version": "2022-11-28",
			...(token ? { Authorization: `Bearer ${token}` } : {}),
			...options.headers,
		};
		const res = await fetch(API + path, { cache: "no-store", ...options, headers });
		if (!res.ok) {
			const error = new Error(`GitHub ${res.status}`);
			error.status = res.status;
			throw error;
		}
		return res.status === 204 ? null : res.json();
	}

	function errorMessage(err) {
		switch (err && err.status) {
			case 401:
				return "Tu sesión venció. Cerrá sesión y volvé a entrar al CMS.";
			case 403:
				return "GitHub no nos dejó hacerlo (permisos o demasiados pedidos). Probá en unos minutos o avisale al equipo.";
			case 404:
				return "No encontramos el repositorio o el workflow. Avisale al equipo.";
			case 422:
				return "Alguien guardó algo justo en este momento. Revisá la lista y probá de nuevo.";
			default:
				return "No pudimos conectarnos con GitHub. Revisá tu conexión y probá de nuevo.";
		}
	}

	// --- Lista de cambios -----------------------------------------------------
	// Listamos los archivos que difieren entre `main` y `preview` (el diff
	// neto), no los commits: un cambio que despues se revierte no aparece.
	const COLLECTIONS = [
		["src/content/guardapolvos/", "Guardapolvo"],
		["src/content/gallery/", "Foto de la galería"],
		["src/content/stamps/", "Estampa"],
		["src/content/pockets/", "Bolsillo"],
		["src/content/bases/", "Tela base"],
	];
	const SETTINGS = {
		"src/content/site.json": "Contenido y datos del sitio",
		"src/content/seo.json": "SEO / Metadatos",
		"src/content/detalles.json": "Talles y guía de medidas",
	};
	const VERBS = { added: "Nuevo", removed: "Borrado" }; // el resto es "Editado"
	const MEDIA_VERBS = { added: "Foto subida", removed: "Foto borrada" };

	const baseName = (path) => path.split("/").pop();

	// El texto del renglon de un archivo de contenido o de una foto, o null si
	// el archivo es codigo del sitio.
	function describe(file) {
		const path = file.filename;
		if (path.startsWith("public/media/")) {
			return `${MEDIA_VERBS[file.status] || "Foto cambiada"}: ${baseName(path)}`;
		}
		const verb = VERBS[file.status] || "Editado";
		if (SETTINGS[path]) return `${verb}: ${SETTINGS[path]}`;
		const collection = COLLECTIONS.find(([folder]) => path.startsWith(folder));
		if (!collection) return null;
		return `${verb}: ${collection[1]} “${baseName(path).replace(/\.json$/, "")}”`;
	}

	// Devuelve los renglones: uno por archivo de contenido o foto, y uno solo
	// para todo el codigo del sitio, que no se puede descartar desde aca.
	async function loadPending() {
		const data = await github("/compare/main...preview");
		const changes = [];
		const code = [];
		for (const file of data.files || []) {
			const label = describe(file);
			if (label) changes.push({ key: file.filename, label, file });
			else code.push(file.filename);
		}
		if (code.length > 0) {
			changes.push({ key: "code", label: "Ajustes técnicos del sitio", technical: true, detail: code.join("\n") });
		}
		return changes;
	}

	// Deja los archivos de un renglon como estan en `main`, con un solo commit
	// sobre `preview`. Usa la API de Git, asi que no baja ni sube el contenido
	// (sirve para fotos de cualquier tamaño). Si `preview` cambio mientras
	// tanto, GitHub rechaza el avance de la rama (422) y no pisamos nada.
	async function discard(change) {
		const { filename, previous_filename: previous } = change.file;
		const [head, mainTree] = await Promise.all([
			github("/git/ref/heads/preview"),
			github("/git/trees/main?recursive=1"),
		]);
		if (mainTree.truncated) throw new Error("tree-truncated");
		const headCommit = await github(`/git/commits/${head.object.sha}`);
		// Un archivo que no esta en `main` se borra (sha null). Uno renombrado
		// vuelve a su nombre anterior.
		const entries = [filename, previous].filter(Boolean).map((path) => {
			const blob = mainTree.tree.find((entry) => entry.path === path);
			return { path, mode: blob ? blob.mode : "100644", type: "blob", sha: blob ? blob.sha : null };
		});
		const send = (method, path, body) =>
			github(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
		const tree = await send("POST", "/git/trees", { base_tree: headCommit.tree.sha, tree: entries });
		const commit = await send("POST", "/git/commits", {
			message: `Discard changes to ${filename}`,
			tree: tree.sha,
			parents: [head.object.sha],
		});
		await send("PATCH", "/git/refs/heads/preview", { sha: commit.sha, force: false });
	}

	// --- Seguimiento del deploy -----------------------------------------------
	// promote.yml y deploy.yml corren los dos sobre `main`. Esperamos los runs
	// creados despues de publicar: si alguno falla, fallo la publicacion; si
	// deploy.yml termina bien, el sitio en vivo ya esta actualizado.
	async function checkDeploy(publishedAt) {
		const data = await github("/actions/runs?branch=main&per_page=10");
		const runs = data.workflow_runs.filter(
			(run) => Date.parse(run.created_at) >= publishedAt - CLOCK_SKEW_MS,
		);
		if (runs.some((run) => run.status === "completed" && run.conclusion !== "success")) {
			return "failed";
		}
		const deploy = runs.find((run) => run.path === ".github/workflows/deploy.yml");
		if (deploy && deploy.status === "completed") return "done";
		return Date.now() - publishedAt > MAX_WATCH_MS ? "slow" : "publishing";
	}

	function readPublishedAt() {
		const value = Number(sessionStorage.getItem(PUBLISHED_AT_KEY));
		return value && Date.now() - value < MAX_WATCH_MS ? value : null;
	}

	// --- Estilos --------------------------------------------------------------
	const C = {
		cream: "#FFFDF9",
		sand: "#F4F0E8",
		ink: "#3D4651",
		muted: "#737E8B",
		line: "#ECE6DC",
		skyInk: "#3E6C8A",
		mint: "#C9E9D5",
		mintDeep: "#65AE85",
		butter: "#FBEAAE",
		pink: "#F8C7D7",
		pinkDeep: "#E486A4",
	};
	const FONT_HEAD = "'Baloo 2', system-ui, sans-serif";
	const FONT_BODY = "'Nunito', system-ui, sans-serif";

	const pageStyle = {
		minHeight: "100%",
		background: C.cream,
		color: C.ink,
		fontFamily: FONT_BODY,
		padding: "32px 24px",
		boxSizing: "border-box",
	};
	const columnStyle = { maxWidth: "720px", margin: "0 auto" };
	const titleStyle = {
		margin: "0 0 4px",
		fontFamily: "'Oooh Baby', cursive",
		fontWeight: 400,
		fontSize: "44px",
		lineHeight: 1.1,
		color: C.skyInk,
	};
	const pill = (background, color) => ({
		display: "inline-flex",
		alignItems: "center",
		gap: "8px",
		padding: "11px 20px",
		borderRadius: "9999px",
		border: 0,
		background,
		color,
		fontFamily: FONT_HEAD,
		fontWeight: 700,
		fontSize: "15px",
		cursor: "pointer",
		textDecoration: "none",
	});
	const notice = (background) => ({
		padding: "16px 20px",
		borderRadius: "18px",
		background,
		margin: "0 0 20px",
		lineHeight: 1.4,
	});

	// --- Componentes ----------------------------------------------------------
	const smallPill = (background, color) => ({ ...pill(background, color), fontSize: "13px", padding: "6px 12px" });

	// Cada renglon de contenido tiene "Descartar", con confirmacion en el mismo
	// renglon. `busy` apaga los botones mientras se publica o se descarta.
	function ChangeList({ changes, busy, confirmingKey, discardingKey, onAsk, onCancel, onDiscard }) {
		return html`
			<ul style=${{ listStyle: "none", margin: "0 0 24px", padding: 0, display: "flex", flexDirection: "column", gap: "8px" }}>
				${changes.map(
					(change) => html`
						<li
							key=${change.key}
							title=${change.detail || change.key}
							style=${{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap", padding: "10px 12px 10px 16px", background: C.sand, borderRadius: "12px" }}
						>
							<span style=${{ fontFamily: FONT_HEAD, fontWeight: 600, color: change.technical ? C.muted : C.ink, minWidth: 0, overflowWrap: "anywhere" }}>
								${change.label}
							</span>
							${!change.technical &&
							(discardingKey === change.key
								? html`<span style=${{ color: C.muted, fontSize: "13px" }}>Descartando…</span>`
								: confirmingKey === change.key
									? html`<span style=${{ display: "flex", gap: "6px", alignItems: "center" }}>
											<span style=${{ fontSize: "13px" }}>¿Descartar?</span>
											<button type="button" onClick=${() => onDiscard(change)} style=${smallPill(C.pinkDeep, C.cream)}>Sí, descartar</button>
											<button type="button" onClick=${onCancel} style=${smallPill(C.line, C.ink)}>No</button>
										</span>`
									: html`<button type="button" disabled=${busy} onClick=${() => onAsk(change.key)} style=${{ ...smallPill("transparent", C.muted), border: `1px solid ${C.line}`, opacity: busy ? 0.5 : 1 }}>Descartar</button>`)}
						</li>
					`,
				)}
			</ul>
		`;
	}

	function DeployStatus({ phase }) {
		const states = {
			publishing: [C.butter, "Publicando…", "Esto suele tardar uno o dos minutos. Podés seguir trabajando en el CMS."],
			done: [C.mint, "¡Publicado!", "Tus cambios ya están en la página en vivo."],
			failed: [C.pink, "Hubo un problema al publicar", "Probá de nuevo o avisale al equipo."],
			slow: [C.butter, "La publicación está tardando más de lo normal", "Revisá la página en vivo en unos minutos."],
		};
		const [background, title, text] = states[phase];
		return html`
			<div role="status" style=${notice(background)}>
				<strong style=${{ fontFamily: FONT_HEAD, fontSize: "17px" }}>${title}</strong>
				<div style=${{ color: C.ink }}>${text}</div>
				${phase !== "publishing" &&
				html`<a href=${LIVE_URL} target="_blank" rel="noopener" style=${{ ...pill(C.ink, C.cream), marginTop: "12px", fontSize: "13px", padding: "7px 14px" }}>Ver la página</a>`}
			</div>
		`;
	}

	function PublicarPage() {
		// pending: null mientras carga, o { count, changes }
		const [pending, setPending] = useState(null);
		const [loadError, setLoadError] = useState(null);
		const [confirming, setConfirming] = useState(false);
		const [actionError, setActionError] = useState(null);
		const [confirmingDiscard, setConfirmingDiscard] = useState(null);
		const [discarding, setDiscarding] = useState(null);
		const [discarded, setDiscarded] = useState(false);
		const [publishedAt, setPublishedAt] = useState(readPublishedAt);
		const [deployPhase, setDeployPhase] = useState(publishedAt ? "publishing" : null);

		const refresh = useCallback(() => {
			setLoadError(null);
			loadPending()
				.then(setPending)
				.catch((err) => setLoadError(errorMessage(err)));
		}, []);

		useEffect(refresh, []);

		useEffect(() => {
			if (deployPhase !== "publishing") return undefined;
			let stopped = false;
			const tick = () =>
				checkDeploy(publishedAt)
					.then((phase) => {
						if (stopped || phase === "publishing") return;
						setDeployPhase(phase);
						sessionStorage.removeItem(PUBLISHED_AT_KEY);
						refresh();
					})
					.catch(() => {
						/* un error de red aislado: reintentamos en el proximo tick */
					});
			tick();
			const timer = setInterval(tick, POLL_MS);
			return () => {
				stopped = true;
				clearInterval(timer);
			};
		}, [deployPhase, publishedAt]);

		const NO_SESSION = "No encontramos tu sesión. Cerrá sesión y volvé a entrar al CMS.";

		const discardChange = (change) => {
			setConfirmingDiscard(null);
			setActionError(null);
			if (!getToken()) {
				setActionError(NO_SESSION);
				return;
			}
			setDiscarding(change.key);
			discard(change)
				.then(() => setDiscarded(true))
				.catch((err) => setActionError(errorMessage(err)))
				.finally(() => {
					setDiscarding(null);
					refresh();
				});
		};

		const publish = () => {
			setConfirming(false);
			setActionError(null);
			setDiscarded(false);
			if (!getToken()) {
				setActionError(NO_SESSION);
				return;
			}
			const now = Date.now();
			github("/actions/workflows/promote.yml/dispatches", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ ref: "main" }),
			})
				.then(() => {
					sessionStorage.setItem(PUBLISHED_AT_KEY, String(now));
					setPublishedAt(now);
					setDeployPhase("publishing");
				})
				.catch((err) => setActionError(errorMessage(err)));
		};

		const publishing = deployPhase === "publishing";
		const count = pending ? pending.length : 0;

		return html`
			<div style=${pageStyle}>
				<div style=${columnStyle}>
					<h1 style=${titleStyle}>Publicar</h1>
					<p style=${{ margin: "0 0 24px", color: C.muted }}>
						Lo que guardás en el CMS va primero a la
						${" "}<a href=${STAGING_URL} target="_blank" rel="noopener" style=${{ color: C.skyInk, fontWeight: 700 }}>vista previa</a>.
						La vista previa se actualiza más o menos un minuto después de guardar. Cuando esté todo bien, publicalo acá para que llegue a la página en vivo. Si guardaste algo que no querés publicar, descartalo y vuelve a quedar como está en la página en vivo.
					</p>

					${deployPhase && html`<${DeployStatus} phase=${deployPhase} />`}
					${actionError && html`<div role="alert" style=${notice(C.pink)}>${actionError}</div>`}
					${discarded &&
					html`<div role="status" style=${notice(C.mint)}>
						Listo, se descartó. Si tenés abierta esa entrada en el CMS, recargá la página para verla como estaba.
						<div><button type="button" onClick=${() => location.reload()} style=${{ ...smallPill(C.ink, C.cream), marginTop: "12px" }}>Recargar</button></div>
					</div>`}
					${loadError &&
					html`<div role="alert" style=${notice(C.pink)}>
						${loadError}
						<div><button type="button" onClick=${refresh} style=${{ ...pill(C.ink, C.cream), marginTop: "12px", fontSize: "13px", padding: "7px 14px" }}>Reintentar</button></div>
					</div>`}

					${!pending && !loadError && html`<p style=${{ color: C.muted }}>Buscando cambios…</p>`}

					${pending &&
					count === 0 &&
					!publishing &&
					html`<div style=${notice(C.sand)}>No hay cambios para publicar. La página en vivo está al día.</div>`}

					${pending &&
					count > 0 &&
					html`<div>
						<h2 style=${{ margin: "0 0 12px", fontFamily: FONT_HEAD, fontSize: "20px" }}>
							${count === 1 ? "1 cambio para publicar" : `${count} cambios para publicar`}
						</h2>
						<${ChangeList}
							changes=${pending}
							busy=${publishing || discarding !== null}
							confirmingKey=${confirmingDiscard}
							discardingKey=${discarding}
							onAsk=${setConfirmingDiscard}
							onCancel=${() => setConfirmingDiscard(null)}
							onDiscard=${discardChange}
						/>
						${!publishing &&
						!confirming &&
						discarding === null &&
						html`<button type="button" onClick=${() => setConfirming(true)} style=${pill(C.mintDeep, C.cream)}>Publicar a producción</button>`}
						${!publishing &&
						confirming &&
						html`
							<div style=${notice(C.sand)}>
								<strong style=${{ fontFamily: FONT_HEAD }}>¿Publicar estos cambios en la página en vivo?</strong>
								<div style=${{ display: "flex", gap: "8px", marginTop: "12px", flexWrap: "wrap" }}>
									<button type="button" onClick=${publish} style=${pill(C.mintDeep, C.cream)}>Sí, publicar</button>
									<button type="button" onClick=${() => setConfirming(false)} style=${pill(C.line, C.ink)}>Cancelar</button>
								</div>
							</div>
						`}
					</div>`}
				</div>
			</div>
		`;
	}

	CMS.registerCustomPage({
		id: "publicar",
		label: "Publicar",
		icon: "rocket_launch",
		component: PublicarPage,
	});
})();
