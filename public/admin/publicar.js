/*
 * Pagina "Publicar" del CMS (CMS.registerCustomPage, Sveltia 5.x).
 *
 * Muestra la lista de cambios que estan en `preview` y todavia no estan en
 * `main`, y un boton que dispara el workflow `promote.yml`. Ese workflow hace
 * fast-forward de `main` a `preview` y dispara `deploy.yml`, que publica el
 * sitio. Despues de publicar, la pagina sigue los runs de GitHub Actions hasta
 * que el deploy termina.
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
			default:
				return "No pudimos conectarnos con GitHub. Revisá tu conexión y probá de nuevo.";
		}
	}

	// --- Lista de cambios -----------------------------------------------------
	// Los mensajes por defecto de Sveltia son "Create|Update|Delete Coleccion
	// “entrada” +N". Los traducimos y agrupamos los repetidos, porque guardar
	// varias veces la misma entrada deja un commit por guardado.
	const VERBS = { Create: "Nuevo", Update: "Editado", Delete: "Borrado" };
	const CMS_MESSAGE = /^(Create|Update|Delete) (.+?)(?: \+\d+)?$/;

	function describe(message) {
		const firstLine = message.split("\n")[0];
		const match = firstLine.match(CMS_MESSAGE);
		return match
			? { label: `${VERBS[match[1]]}: ${match[2]}`, technical: false }
			: { label: "Ajustes técnicos del sitio", technical: true, detail: firstLine };
	}

	async function loadPending() {
		const data = await github("/compare/main...preview");
		const groups = new Map();
		// Del mas nuevo al mas viejo. Salteamos los merges que hace promote.yml
		// cuando `main` y `preview` divergen.
		for (const commit of [...data.commits].reverse()) {
			if (commit.parents.length > 1) continue;
			const item = describe(commit.commit.message);
			// Los commits del equipo van todos en un renglon; su mensaje queda
			// en el tooltip.
			const key = item.technical ? "technical" : item.label;
			const group = groups.get(key);
			if (group) {
				group.times += 1;
				if (item.detail) group.detail += `\n${item.detail}`;
			} else {
				groups.set(key, { ...item, times: 1, date: commit.commit.author.date });
			}
		}
		return { count: data.ahead_by, changes: [...groups.values()] };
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
	function ChangeList({ changes }) {
		return html`
			<ul style=${{ listStyle: "none", margin: "0 0 24px", padding: 0, display: "flex", flexDirection: "column", gap: "8px" }}>
				${changes.map(
					(change) => html`
						<li
							key=${change.label}
							title=${change.detail || ""}
							style=${{ display: "flex", justifyContent: "space-between", gap: "12px", padding: "12px 16px", background: C.sand, borderRadius: "12px" }}
						>
							<span style=${{ fontFamily: FONT_HEAD, fontWeight: 600, color: change.technical ? C.muted : C.ink }}>
								${change.label}
								${change.times > 1 && !change.technical && html`<span style=${{ color: C.muted, fontWeight: 400 }}> (${change.times} veces)</span>`}
							</span>
							<span style=${{ color: C.muted, fontSize: "13px", whiteSpace: "nowrap" }}>
								${new Date(change.date).toLocaleDateString("es-AR", { day: "numeric", month: "short" })}
							</span>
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
		const [publishError, setPublishError] = useState(null);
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

		const publish = () => {
			setConfirming(false);
			setPublishError(null);
			if (!getToken()) {
				setPublishError("No encontramos tu sesión. Cerrá sesión y volvé a entrar al CMS.");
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
				.catch((err) => setPublishError(errorMessage(err)));
		};

		const publishing = deployPhase === "publishing";
		const count = pending ? pending.count : 0;
		// Contamos renglones y no commits: guardar 3 veces lo mismo es 1 cambio.
		const rows = pending ? pending.changes.length || count : 0;

		return html`
			<div style=${pageStyle}>
				<div style=${columnStyle}>
					<h1 style=${titleStyle}>Publicar</h1>
					<p style=${{ margin: "0 0 24px", color: C.muted }}>
						Lo que guardás en el CMS va primero a la
						${" "}<a href=${STAGING_URL} target="_blank" rel="noopener" style=${{ color: C.skyInk, fontWeight: 700 }}>vista previa</a>.
						La vista previa se actualiza más o menos un minuto después de guardar. Cuando esté todo bien, publicalo acá para que llegue a la página en vivo.
					</p>

					${deployPhase && html`<${DeployStatus} phase=${deployPhase} />`}
					${publishError && html`<div role="alert" style=${notice(C.pink)}>${publishError}</div>`}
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
							${rows === 1 ? "1 cambio para publicar" : `${rows} cambios para publicar`}
						</h2>
						<${ChangeList} changes=${pending.changes} />
						${!publishing &&
						!confirming &&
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
