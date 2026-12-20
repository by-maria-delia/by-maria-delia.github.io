/*
 * Pagina "Mis números" del CMS (CMS.registerCustomPage, Sveltia 5.x).
 *
 * Muestra las metricas que la editora necesita ver: visitas unicas, pedidos
 * por WhatsApp, tasa de conversion y modelos mas vistos, para los ultimos
 * 7, 30 o 90 dias.
 *
 * Los datos vienen de la Share API de Umami Cloud. El share token es publico
 * (cualquiera con la URL de share ya puede ver los datos), asi que tener el
 * SHARE_ID en este script no agrega exposicion. La pagina vive dentro de
 * /admin/, que ya pide login con GitHub.
 */
(() => {
	"use strict";

	const SHARE_ID = "aED8dqVMnpSywatu";
	const API_BASE = "https://gateway-us.umami.is/api";

	const { useState, useEffect } = CMS.React;
	const html = window.html;

	// --- Umami ----------------------------------------------------------------
	let share = null; // { token, websiteId }, se pide una sola vez

	async function getShare() {
		if (share) return share;
		const res = await fetch(`${API_BASE}/share/${SHARE_ID}`);
		if (!res.ok) throw new Error(`share-${res.status}`);
		const data = await res.json();
		if (!data.token || !data.websiteId) throw new Error("share-shape");
		share = { token: data.token, websiteId: data.websiteId };
		return share;
	}

	async function umami(path) {
		const { token, websiteId } = await getShare();
		const res = await fetch(`${API_BASE}/websites/${websiteId}${path}`, {
			headers: { "x-umami-share-token": token, "x-umami-share-context": "1" },
		});
		if (!res.ok) throw new Error(`api-${res.status}`);
		return res.json();
	}

	async function loadStats(days) {
		const endAt = Date.now();
		const startAt = endAt - days * 24 * 60 * 60 * 1000;
		const qs = `startAt=${startAt}&endAt=${endAt}`;
		const [stats, events, models] = await Promise.all([
			umami(`/stats?${qs}`),
			umami(`/metrics?${qs}&type=event&limit=20`),
			umami(`/event-data/events?${qs}&event=customizer_open`),
		]);

		const visitors = stats.visitors || 0;
		const whatsapp = (events || []).find((e) => e.x === "whatsapp_click");
		const orders = whatsapp ? whatsapp.y : 0;
		const pct = visitors > 0 ? (orders / visitors) * 100 : 0;
		const conversion =
			pct === 0 ? "0%" : pct < 1 ? `${pct.toFixed(1)}%` : `${Math.round(pct)}%`;
		const topModels = (models || [])
			.filter((e) => e.propertyName === "model_name")
			.sort((a, b) => b.total - a.total)
			.slice(0, 5);

		return { visitors, orders, conversion, topModels };
	}

	// --- Estilos --------------------------------------------------------------
	const C = {
		cream: "#FFFDF9",
		sand: "#F4F0E8",
		ink: "#3D4651",
		muted: "#737E8B",
		line: "#ECE6DC",
		sky: "#C3E1F2",
		skyInk: "#3E6C8A",
		mint: "#C9E9D5",
		mintDeep: "#65AE85",
		pink: "#F8C7D7",
		pinkDeep: "#E486A4",
	};
	const FONT_HEAD = "'Baloo 2', system-ui, sans-serif";

	function Card({ label, value, color, background }) {
		return html`
			<div style=${{ background, borderRadius: "18px", padding: "18px 20px", display: "flex", flexDirection: "column", gap: "6px", minWidth: 0 }}>
				<div style=${{ fontFamily: FONT_HEAD, fontSize: "13px", fontWeight: 600, color: C.muted }}>${label}</div>
				<div style=${{ fontFamily: FONT_HEAD, fontSize: "38px", fontWeight: 800, color, lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>${value}</div>
			</div>
		`;
	}

	function Stats({ data }) {
		return html`
			<div>
			<div style=${{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "12px", marginBottom: "24px" }}>
				<${Card} label="Visitas únicas" value=${data.visitors} color=${C.skyInk} background=${C.sky} />
				<${Card} label="Pedidos por WhatsApp" value=${data.orders} color=${C.mintDeep} background=${C.mint} />
				<${Card} label="Tasa de conversión" value=${data.conversion} color=${C.pinkDeep} background=${C.pink} />
			</div>
			<h2 style=${{ margin: "0 0 12px", fontFamily: FONT_HEAD, fontSize: "18px", fontWeight: 700 }}>Modelos más vistos</h2>
			${data.topModels.length === 0
				? html`<div style=${{ color: C.muted, textAlign: "center", padding: "24px", background: C.sand, borderRadius: "12px", fontFamily: FONT_HEAD }}>
						Todavía nadie abrió el personalizador en este período.
					</div>`
				: html`<ol style=${{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: "8px" }}>
						${data.topModels.map(
							(model, i) => html`
								<li key=${model.propertyValue} style=${{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", padding: "10px 14px", background: C.sand, borderRadius: "12px" }}>
									<span style=${{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
										<span style=${{ display: "grid", placeItems: "center", width: "24px", height: "24px", borderRadius: "9999px", background: C.pinkDeep, color: C.cream, fontFamily: FONT_HEAD, fontWeight: 700, fontSize: "12px" }}>${i + 1}</span>
										<span style=${{ fontFamily: FONT_HEAD, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>${model.propertyValue}</span>
									</span>
									<span style=${{ fontFamily: FONT_HEAD, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>${model.total}</span>
								</li>
							`,
						)}
					</ol>`}
			</div>
		`;
	}

	function MisNumerosPage() {
		const [days, setDays] = useState(30);
		// { status: "loading" } | { status: "ready", data } | { status: "error", message }
		const [state, setState] = useState({ status: "loading" });

		useEffect(() => {
			let current = true;
			setState({ status: "loading" });
			loadStats(days)
				.then((data) => current && setState({ status: "ready", data }))
				.catch((err) => current && setState({ status: "error", message: String((err && err.message) || err) }));
			return () => {
				current = false;
			};
		}, [days]);

		return html`
			<div style=${{ minHeight: "100%", background: C.cream, color: C.ink, fontFamily: "'Nunito', system-ui, sans-serif", padding: "32px 24px", boxSizing: "border-box" }}>
				<div style=${{ maxWidth: "720px", margin: "0 auto" }}>
					<div style=${{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap", marginBottom: "24px" }}>
						<h1 style=${{ margin: 0, fontFamily: "'Oooh Baby', cursive", fontWeight: 400, fontSize: "44px", lineHeight: 1.1, color: C.skyInk }}>Mis números</h1>
						<select
							aria-label="Período"
							value=${days}
							onChange=${(e) => setDays(Number(e.target.value))}
							style=${{ padding: "8px 12px", borderRadius: "9999px", border: `1px solid ${C.line}`, background: C.cream, color: C.ink, fontFamily: FONT_HEAD, fontWeight: 600, fontSize: "13px", cursor: "pointer" }}
						>
							<option value="7">Últimos 7 días</option>
							<option value="30">Últimos 30 días</option>
							<option value="90">Últimos 90 días</option>
						</select>
					</div>
					${state.status === "loading" &&
					html`<div style=${{ textAlign: "center", color: C.muted, padding: "40px 0", fontFamily: FONT_HEAD, fontWeight: 600 }}>Cargando…</div>`}
					${state.status === "error" &&
					html`<div role="alert" style=${{ color: C.pinkDeep, textAlign: "center", padding: "32px 16px", fontFamily: FONT_HEAD }}>
						No pudimos cargar los datos.
						<br /><small style=${{ color: C.muted, fontWeight: 400 }}>${state.message}</small>
					</div>`}
					${state.status === "ready" && html`<${Stats} data=${state.data} />`}
				</div>
			</div>
		`;
	}

	CMS.registerCustomPage({
		id: "mis-numeros",
		label: "Mis números",
		icon: "monitoring",
		component: MisNumerosPage,
	});
})();
