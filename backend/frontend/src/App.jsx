// App.jsx
import React, { useEffect, useState, useRef, useCallback } from "react";
import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
  useMap,
  useMapEvent,
  CircleMarker,
} from "react-leaflet";
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import "leaflet-routing-machine";
import "leaflet.heat";
import axios from "axios";
import SearchBox from "./components/SearchBox.jsx"; // deja tu SearchBox como antes

// optional cluster (try to require gracefully)
let MarkerClusterGroup = null;
try {
  // eslint-disable-next-line global-require
  require("leaflet.markercluster");
  // eslint-disable-next-line global-require
  require("leaflet.markercluster/dist/MarkerCluster.css");
  // eslint-disable-next-line global-require
  require("leaflet.markercluster/dist/MarkerCluster.Default.css");
  // eslint-disable-next-line global-require
  MarkerClusterGroup = require("react-leaflet-markercluster").default;
} catch (err) {
  // cluster optional; if not present no problem
  MarkerClusterGroup = null;
}

/* =========
   ICONOS DEFAULT (Leaflet)
   ========= */
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl:
    "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
  iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
  shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
});

/* =========
   STYLES (inline para portabilidad)
   Mantengo estética sobria similar a la que ya usas,
   con panel inferior y buscador superior tipo Google Maps.
   ========= */
const styles = {
  app: { display: "flex", height: "100vh", width: "100%", fontFamily: "Inter, system-ui, -apple-system, 'Segoe UI', Roboto" },
  sidebar: {
    width: 380,
    background: "#071028",
    color: "#e6eef8",
    padding: 18,
    display: "flex",
    flexDirection: "column",
    gap: 12,
    boxShadow: "2px 0 24px rgba(0,0,0,0.6)",
    zIndex: 4000,
  },
  title: { color: "#60a5fa", fontSize: 18, fontWeight: 700 },
  small: { color: "#9fb4c9", fontSize: 13 },
  mapWrap: { flex: 1, position: "relative" },
  floatingControls: { position: "absolute", right: 18, top: 18, display: "flex", flexDirection: "column", gap: 8, zIndex: 9999 },
  fab: { padding: "8px 10px", borderRadius: 8, border: "none", cursor: "pointer" },
  bottomPanel: {
    position: "absolute",
    left: 20,
    right: 20,
    bottom: 18,
    zIndex: 9999,
    background: "linear-gradient(180deg, rgba(8,10,14,0.85), rgba(4,6,12,0.95))",
    borderRadius: 12,
    padding: 14,
    boxShadow: "0 8px 30px rgba(2,6,23,0.6)",
    color: "#e6eef8",
    display: "flex",
    gap: 12,
    alignItems: "center",
    transition: "transform .2s ease, opacity .2s ease",
  },
  bottomLeft: { flex: 1 },
  riskBadge: { fontWeight: 800 },
  instrBox: { marginTop: 6, fontSize: 14, color: "#cfe8ff" },
  subtle: { color: "#86a6bf", fontSize: 12 },
};

/* =========
   Helpers: Haversine & formatters
   ========= */
function toRad(deg) { return (deg * Math.PI) / 180; }
function haversineDistanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}
const formatDistance = (m) => (m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.round(m)} m`);
const formatTimeMin = (s) => `${(s / 60).toFixed(1)} min`;

/* =========
   Heatmap Layer (reutilizable)
   ========= */
function HeatmapLayer({ points }) {
  const map = useMap();
  useEffect(() => {
    if (!points || points.length === 0) return;
    const layer = L.heatLayer(points, { radius: 28, blur: 18, maxZoom: 15 }).addTo(map);
    return () => { if (map && layer) map.removeLayer(layer); };
  }, [points, map]);
  return null;
}

/* =========
   Map double-click to set start/end
   ========= */
function MapClickHandler({ onSetStart, onSetEnd }) {
  const stateRef = useRef(0);
  useMapEvent("dblclick", (e) => {
    if (stateRef.current === 0) {
      onSetStart([e.latlng.lat, e.latlng.lng]);
      stateRef.current = 1;
    } else {
      onSetEnd([e.latlng.lat, e.latlng.lng]);
      stateRef.current = 0;
    }
  });
  return null;
}

/* =========
   RoutingMachine:
   - mantiene control sin recrearlo
   - emite route, steps, coords
   - soporta dashArray para caminata
   ========= */
function RoutingMachine({ start, end, mode, onRoute, onInstructions, showInstructions }) {
  const map = useMap();
  const controlRef = useRef(null);

  const speak = (text) => {
    try {
      if (!showInstructions) return;
      if (!("speechSynthesis" in window)) return;
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "es-ES";
      u.rate = 1;
      window.speechSynthesis.speak(u);
    } catch (err) { console.warn("TTS", err); }
  };

  const wazeLike = (instr) => {
    if (!instr) return "";
    const d = instr.distance ? Math.round(instr.distance) : null;
    if (instr.text && d != null) return `En ${d} m, ${instr.text}`;
    if (instr.text) return instr.text;
    if (d != null) return `Continúa por ${d} metros`;
    return "";
  };

  useEffect(() => {
    if (!start || !end) return;
    if (controlRef.current) {
      try {
        controlRef.current.setWaypoints([L.latLng(start[0], start[1]), L.latLng(end[0], end[1])]);
        return;
      } catch (err) {
        try { map.removeControl(controlRef.current); } catch (e) {}
        controlRef.current = null;
      }
    }

    const router = L.Routing.osrmv1({ serviceUrl: "https://router.project-osrm.org/route/v1/", profile: mode === "walk" ? "foot" : "car" });

    const style = { color: mode === "walk" ? "#f59e0b" : "#14b8a6", weight: 5, opacity: 0.95, dashArray: mode === "walk" ? "8,8" : null };

    const rc = L.Routing.control({
      waypoints: [L.latLng(start[0], start[1]), L.latLng(end[0], end[1])],
      router,
      showAlternatives: false,
      routeWhileDragging: false,
      addWaypoints: false,
      draggableWaypoints: false,
      fitSelectedRoute: true,
      createMarker: (i, wp) => L.marker(wp.latLng, { riseOnHover: true }),
      lineOptions: { styles: [style] },
      show: false,
    })
      .on("routesfound", (e) => {
        const route = e.routes[0];
        const distance = route.summary.totalDistance || 0;
        // Forzar tiempo realista segun modo:
        const speed_m_s = mode === "walk" ? 1.3888889 : 11.1111111; // 5 km/h vs 40 km/h
        const time = Math.round(distance / speed_m_s);

        // normalize coords -> {lat,lng}
        const coords = (route.coordinates || []).map((c) => {
          if (c && typeof c.lat === "number" && typeof c.lng === "number") return { lat: c.lat, lng: c.lng };
          if (Array.isArray(c) && c.length >= 2) return { lat: c[1], lng: c[0] };
          return c;
        });

        // try to extract instructions (may vary by router)
        let steps = [];
        if (route.instructions && Array.isArray(route.instructions) && route.instructions.length) {
          steps = route.instructions.map((instr) => ({
            text: instr.text,
            distance: instr.distance,
            time: instr.time,
            maneuver: instr.sign,
            point: instr.exit ? instr.exit : null,
          }));
        } else if (route.steps && Array.isArray(route.steps) && route.steps.length) {
          steps = route.steps.map((s) => ({ text: s.instruction || s.name || "Sigue", distance: s.distance || 0, time: s.duration || 0 }));
        } else {
          // fallback (simple)
          steps = [{ text: "Sigue por la ruta hasta el destino", distance, time }];
        }

        const messages = steps.slice(0, 999).map((s, i) => ({ id: i, raw: s, human: wazeLike(s) || s.text || "Sigue" }));

        onRoute && onRoute({ coords, distance, time, summary: route.summary, rawRoute: route });
        onInstructions && onInstructions(messages);

        if (messages.length > 0) speak(`Ruta lista. ${messages[0].human}`);
        else speak("Ruta lista. Sigue las indicaciones del mapa.");
      })
      .addTo(map);

    controlRef.current = rc;
    return () => {
      if (controlRef.current) {
        try { map.removeControl(controlRef.current); } catch (err) {}
        controlRef.current = null;
      }
    };
  }, [start, end, mode, map, onRoute, onInstructions, showInstructions]);

  return null;
}

/* =========
   MAIN APP
   ========= */
export default function App() {
  // events (delitos)
  const [events, setEvents] = useState([]);
  const [filtered, setFiltered] = useState([]);
  // filters
  const [filterType, setFilterType] = useState("todos");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [searchText, setSearchText] = useState("");

  // routing / ui
  const [startLoc, setStartLoc] = useState(null);
  const [endLoc, setEndLoc] = useState(null);
  const [mode, setMode] = useState("car");
  const [route, setRoute] = useState(null); // {coords, distance, time, summary}
  const [instructions, setInstructions] = useState([]); // array of {id, human, raw}
  const [activeInstructionIndex, setActiveInstructionIndex] = useState(0);
  const [riskComments, setRiskComments] = useState([]);
  const [riskLevel, setRiskLevel] = useState("—");
  const [followPosition, setFollowPosition] = useState(false);
  const [proximityMeters, setProximityMeters] = useState(300);
  const [showInstructions, setShowInstructions] = useState(true);
  const watchRef = useRef(null);
  const mapRef = useRef(null);
  const [filtersOpen, setFiltersOpen] = useState(true);

  // UI: top search visibility like Google Maps quick UI
  const [searchOpen, setSearchOpen] = useState(false);

  /* =========
     LOAD EVENTS (from your backend)
     ========= */
  useEffect(() => {
    axios.get("http://127.0.0.1:8000/api/events")
      .then((res) => {
        const data = Array.isArray(res.data) ? res.data : [];
        const normalized = data.map((d, idx) => ({
          id: d.id ?? idx,
          lat: Number(d.lat),
          lon: Number(d.lon),
          type: d.type ?? "desconocido",
          barrio: d.barrio ?? "",
          datetime: d.datetime ?? "",
          raw: d,
        }));
        setEvents(normalized);
        setFiltered(normalized);
      })
      .catch((err) => { console.error("Error fetching events:", err); setEvents([]); setFiltered([]); });
  }, []);

  /* =========
     reactive filters
     ========= */
  useEffect(() => {
    let tmp = [...events];
    if (filterType !== "todos") tmp = tmp.filter((e) => e.type === filterType);
    if (startDate) tmp = tmp.filter((e) => new Date(e.datetime) >= new Date(startDate));
    if (endDate) tmp = tmp.filter((e) => new Date(e.datetime) <= new Date(endDate));
    if (searchText) tmp = tmp.filter((e) => (e.barrio && e.barrio.toLowerCase().includes(searchText.toLowerCase())) || (e.type && e.type.toLowerCase().includes(searchText.toLowerCase())));
    setFiltered(tmp);
  }, [filterType, startDate, endDate, searchText, events]);

  /* =========
     Calculate risk relative to route:
     - sample route coords for perf
     - find nearest event within proximityMeters
     - classify: <100 Alto, 100-300 Medio, >300 Bajo/none
     ========= */
  useEffect(() => {
    if (!route || !route.coords || route.coords.length === 0) {
      setRiskComments([]);
      setRiskLevel("—");
      return;
    }
    const coords = route.coords;
    const sampleStep = Math.max(1, Math.floor(coords.length / 800));
    let nearest = null;
    for (const ev of filtered) {
      let minDist = Infinity;
      for (let i = 0; i < coords.length; i += sampleStep) {
        const p = coords[i];
        const d = haversineDistanceMeters(p.lat, p.lng, ev.lat, ev.lon);
        if (d < minDist) minDist = d;
        if (minDist <= 0) break;
      }
      if (minDist <= proximityMeters) {
        if (!nearest || minDist < nearest.dist) nearest = { ev, dist: Math.round(minDist) };
      }
    }

    if (!nearest) {
      setRiskComments([{ text: "🟢 Sin eventos cercanos (riesgo bajo)", ev: null, dist: null }]);
      setRiskLevel("Bajo ✅");
    } else {
      const d = nearest.dist;
      let level = "Bajo ✅", badge = "🟢";
      if (d < 100) { level = "Alto 🔴"; badge = "🔴"; }
      else if (d >= 100 && d <= 300) { level = "Medio 🟡"; badge = "🟡"; }
      const text = `${badge} ${nearest.ev.type} a ${formatDistance(d)} de tu ruta (${level.toLowerCase()}) — ${nearest.ev.barrio || "zona desconocida"}`;
      setRiskComments([{ text, ev: nearest.ev, dist: d }]);
      setRiskLevel(level);
    }
  }, [route, filtered, proximityMeters]);

  /* =========
     Instruction progression:
     - we show only one instruction at a time (activeInstructionIndex)
     - update active index based on user's real position (watchPosition)
     - if no real position, user can click "Simular" (not included here) or route created by double click
     ========= */
  // find the nearest route coordinate to a given position and set active instruction accordingly
  const updateActiveInstructionByPosition = useCallback((pos) => {
    if (!route || !route.coords || route.coords.length === 0 || instructions.length === 0) return;
    // strategy: compare distance from pos to each route coord -> find closest coord index
    let minD = Infinity, minIdx = 0;
    for (let i = 0; i < route.coords.length; i += Math.max(1, Math.floor(route.coords.length / 1000))) {
      const p = route.coords[i];
      const d = haversineDistanceMeters(pos[0], pos[1], p.lat, p.lng);
      if (d < minD) { minD = d; minIdx = i; }
    }
    // map coord index to instruction index: find instruction whose route coordinate is nearest (approx)
    // simplest: choose instruction index proportional to position along coords
    const frac = minIdx / Math.max(1, route.coords.length - 1);
    const newIdx = Math.min(instructions.length - 1, Math.max(0, Math.round(frac * (instructions.length - 1))));
    setActiveInstructionIndex(newIdx);
  }, [route, instructions]);

  /* =========
     geolocation follow: updates startLoc and active instruction
     ========= */
  const toggleFollow = () => {
    if (!followPosition) {
      if (!("geolocation" in navigator)) { alert("Tu navegador no soporta geolocalización."); return; }
      const id = navigator.geolocation.watchPosition((pos) => {
        const coords = [pos.coords.latitude, pos.coords.longitude];
        setStartLoc(coords);
        if (mapRef.current) {
          try { mapRef.current.setView(coords, 16, { animate: true }); } catch (err) {}
        }
        // update instruction progression
        updateActiveInstructionByPosition(coords);
      }, (err) => { console.warn("watch error", err); }, { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 });
      watchRef.current = id;
      setFollowPosition(true);
    } else {
      if (watchRef.current != null) navigator.geolocation.clearWatch(watchRef.current);
      watchRef.current = null;
      setFollowPosition(false);
    }
  };

  /* =========
     When routing machine emits route & instructions -> store them
     ========= */
  const onRoute = useCallback((r) => {
    // r: {coords, distance, time}
    setRoute(r);
    // reset active instruction
    setActiveInstructionIndex(0);
  }, []);

  const onInstructions = useCallback((msgs) => {
    setInstructions(msgs || []);
    setActiveInstructionIndex(0);
  }, []);

  /* =========
     clear route
     ========= */
  const clearRoute = () => {
    setRoute(null);
    setInstructions([]);
    setActiveInstructionIndex(0);
    setRiskComments([]);
    setRiskLevel("—");
    setEndLoc(null);
  };

  /* =========
     When start/end change, ensure mapRef center and minor adjustments
     ========= */
  useEffect(() => {
    if (startLoc && mapRef.current) {
      try { mapRef.current.setView(startLoc, 14, { animate: true }); } catch (err) {}
    }
  }, [startLoc]);

  /* =========
     Render
     ========= */
  return (
    <div style={{ display: "flex", height: "100vh", width: "100%" }}>
      {/* Sidebar (left) */}
      <aside style={styles.sidebar}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <div style={styles.title}>🧭 Mapa de Riesgo Pro</div>
            <div style={styles.small}>Indicaciones estilo Waze · Voz en español · UI Pro</div>
          </div>
          <div>
            <button
              onClick={() => setSearchOpen((s) => !s)}
              style={{ ...styles.fab, background: "#0ea5a7", color: "#021025" }}
            >
              {searchOpen ? "Cerrar" : "Buscar"}
            </button>
          </div>
        </div>

        {/* Quick search (mimic google maps minimal) */}
        {searchOpen && (
          <div style={{ marginTop: 8 }}>
            <SearchBox onSelectLocation={(coords) => { setStartLoc(coords); setSearchOpen(false); }} placeholder="Buscar dirección o lugar..." />
          </div>
        )}

        {/* Route controls */}
        <div style={{ marginTop: 8, background: "#041021", padding: 12, borderRadius: 10 }}>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>Ruta</div>

          <div style={{ marginBottom: 8 }}>
            <label style={{ color: "#9fb4c9", fontSize: 13 }}>Inicio</label>
            <SearchBox onSelectLocation={(coords) => setStartLoc(coords)} placeholder={startLoc ? formatDistance(startLoc) : "Buscar inicio..."} />
          </div>

          <div style={{ marginBottom: 8 }}>
            <label style={{ color: "#9fb4c9", fontSize: 13 }}>Destino</label>
            <SearchBox onSelectLocation={(coords) => setEndLoc(coords)} placeholder="Buscar destino..." />
          </div>

          <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
            <select value={mode} onChange={(e) => setMode(e.target.value)} style={{ flex: 1, padding: 8, borderRadius: 8, background: "#061226", color: "#e6eef8", border: "none" }}>
              <option value="car">🚗 Vehículo</option>
              <option value="walk">🚶‍♂️ Caminando</option>
            </select>
            <button style={{ ...styles.fab, background: "#2563eb", color: "#fff" }} onClick={() => { if (!startLoc || !endLoc) return alert("Selecciona inicio y destino."); setTimeout(() => setRoute((r) => r), 20); }}>
              Iniciar
            </button>
            <button style={{ ...styles.fab, background: "#ef4444", color: "#fff" }} onClick={clearRoute}>Limpiar</button>
          </div>

          <div style={{ marginTop: 10 }}>
            <label style={{ color: "#9fb4c9", fontSize: 13 }}>Radio proximidad: <strong>{proximityMeters} m</strong></label>
            <input type="range" min={50} max={2500} step={10} value={proximityMeters} onChange={(e) => setProximityMeters(Number(e.target.value))} style={{ width: "100%", marginTop: 6 }} />
          </div>

          <div style={{ marginTop: 8, display: "flex", alignItems: "center", gap: 8 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 8, color: "#9fb4c9" }}>
              <input type="checkbox" checked={showInstructions} onChange={(e) => setShowInstructions(e.target.checked)} />
              Mostrar indicaciones (voz)
            </label>
            <div style={{ marginLeft: "auto", color: "#86a6bf", fontSize: 12 }}>{route ? `${formatDistance(route.distance)} • ${formatTimeMin(route.time)}` : "—"}</div>
          </div>
        </div>

        {/* Filters */}
        <div style={{ marginTop: 12, background: "#041021", padding: 12, borderRadius: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", cursor: "pointer" }} onClick={() => setFiltersOpen((s) => !s)}>
            <strong>Filtros</strong>
            <div style={{ color: "#9fb4c9" }}>{filtersOpen ? "▲" : "▼"}</div>
          </div>
          {filtersOpen && (
            <div style={{ marginTop: 8 }}>
              <div style={{ marginBottom: 8 }}>
                <label style={{ color: "#9fb4c9" }}>Tipo</label>
                <select value={filterType} onChange={(e) => setFilterType(e.target.value)} style={{ width: "100%", padding: 8, borderRadius: 8, background: "#061226", color: "#e6eef8", border: "none" }}>
                  <option value="todos">Todos</option>
                  <option value="hurto">Hurto</option>
                  <option value="agresion">Agresión</option>
                  <option value="vandalismo">Vandalismo</option>
                  <option value="otros">Otros</option>
                </select>
              </div>

              <div style={{ display: "flex", gap: 8 }}>
                <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} style={{ flex: 1, padding: 8, borderRadius: 8, background: "#061226", color: "#e6eef8", border: "none" }} />
                <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} style={{ flex: 1, padding: 8, borderRadius: 8, background: "#061226", color: "#e6eef8", border: "none" }} />
              </div>

              <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                <button style={{ ...styles.fab, background: "#2563eb", color: "#fff", flex: 1 }} onClick={() => alert("Filtros aplicados")}>Aplicar</button>
                <button style={{ ...styles.fab, background: "transparent", border: "1px solid rgba(255,255,255,0.06)", color: "#9fb4c9" }} onClick={() => { setFilterType("todos"); setStartDate(""); setEndDate(""); setSearchText(""); }}>Reset</button>
              </div>
            </div>
          )}
        </div>

        <div style={{ marginTop: 12, color: "#6b7280", fontSize: 12 }}>
          Tip: Doble clic en el mapa para marcar inicio/destino. Presiona "Seguir" para navegación en vivo.
        </div>
      </aside>

      {/* Map area */}
      <div style={styles.mapWrap}>
        {/* floating controls */}
        <div style={styles.floatingControls}>
          <button onClick={toggleFollow} style={{ ...styles.fab, background: followPosition ? "#ef4444" : "#0ea5a7", color: "#021025" }}>
            {followPosition ? "⏸️ Detener" : "📍 Seguir"}
          </button>
          <button onClick={() => {
            // quick center: if startLoc exists go to start, else user location
            if (startLoc && mapRef.current) { try { mapRef.current.setView(startLoc, 15, { animate: true }); } catch (e) {} }
            else if (navigator.geolocation) navigator.geolocation.getCurrentPosition((p) => mapRef.current && mapRef.current.setView([p.coords.latitude, p.coords.longitude], 15));
          }} style={{ ...styles.fab, background: "#60a5fa", color: "#021025" }}>
            📌 Centrar
          </button>
        </div>

        <MapContainer center={[4.60971, -74.08175]} zoom={13} style={{ height: "100%", width: "100%" }} doubleClickZoom={false} whenCreated={(m) => { mapRef.current = m; }}>
          <TileLayer attribution='&copy; OpenStreetMap' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />

          {/* heatmap */}
          <HeatmapLayer points={filtered.map((ev) => [ev.lat, ev.lon, 0.7])} />

          {/* double click handler */}
          <MapClickHandler onSetStart={setStartLoc} onSetEnd={setEndLoc} />

          {/* start / end markers */}
          {startLoc && <Marker position={startLoc}><Popup>Inicio</Popup></Marker>}
          {endLoc && <Marker position={endLoc}><Popup>Destino</Popup></Marker>}

          {/* routing */}
          <RoutingMachine start={startLoc} end={endLoc} mode={mode} onRoute={onRoute} onInstructions={onInstructions} showInstructions={showInstructions} />

          {/* event markers: use cluster if available for professional look */}
          {MarkerClusterGroup ? (
            <MarkerClusterGroup chunkedLoading>
              {filtered.map((ev) => (
                <Marker key={ev.id} position={[ev.lat, ev.lon]}>
                  <Popup>
                    <div style={{ minWidth: 180 }}>
                      <strong>{ev.type}</strong>
                      <div style={{ fontSize: 12, color: "#6b7280" }}>{ev.barrio}</div>
                      <div style={{ fontSize: 12, marginTop: 6 }}>{new Date(ev.datetime).toLocaleString()}</div>
                    </div>
                  </Popup>
                </Marker>
              ))}
            </MarkerClusterGroup>
          ) : (
            filtered.map((ev) => (
              <Marker key={ev.id} position={[ev.lat, ev.lon]}>
                <Popup>
                  <div style={{ minWidth: 180 }}>
                    <strong>{ev.type}</strong>
                    <div style={{ fontSize: 12, color: "#6b7280" }}>{ev.barrio}</div>
                    <div style={{ fontSize: 12, marginTop: 6 }}>{new Date(ev.datetime).toLocaleString()}</div>
                  </div>
                </Popup>
              </Marker>
            ))
          )}

          {/* OPTIONAL: show small colored circle on route points that are near events (non-intrusive) */}
          {route && filtered.length > 0 && (() => {
            // compute route points that are near an event (within proximityMeters)
            const nearPoints = [];
            const sampleStep = Math.max(1, Math.floor(route.coords.length / 800));
            for (let i = 0; i < route.coords.length; i += sampleStep) {
              const p = route.coords[i];
              for (const ev of filtered) {
                const d = haversineDistanceMeters(p.lat, p.lng, ev.lat, ev.lon);
                if (d <= proximityMeters) { nearPoints.push({ lat: p.lat, lng: p.lng, dist: Math.round(d), ev }); break; }
              }
            }
            return nearPoints.slice(0, 60).map((p, idx) => (
              <CircleMarker key={`near-${idx}`} center={[p.lat, p.lng]} radius={6} pathOptions={{ color: p.dist < 100 ? "#ef4444" : p.dist <= 300 ? "#f59e0b" : "#10b981", weight: 2, opacity: 0.95 }}>
                <Popup>{`${p.ev.type} a ${formatDistance(p.dist)}`}</Popup>
              </CircleMarker>
            ));
          })()}

        </MapContainer>

        {/* bottom panel: estado de riesgo + UNA instrucción activa */}
        <div style={styles.bottomPanel} role="status" aria-live="polite">
          <div style={styles.bottomLeft}>
            <div style={{ fontSize: 12, color: "#86a6bf" }}>Estado de riesgo</div>
            <div style={{ marginTop: 6, fontSize: 15, fontWeight: 800 }}>
              {riskComments && riskComments.length > 0 ? riskComments[0].text : "—"}
            </div>

            {/* instruction box: shows only one instruction at a time and updates smoothly */}
            <div style={styles.instrBox}>
              <div style={{ fontSize: 12, color: "#9fb4c9" }}>Indicación</div>
              <div style={{ marginTop: 6, fontSize: 16, fontWeight: 700 }}>
                {instructions && instructions.length > 0 ? (instructions[activeInstructionIndex] ? instructions[activeInstructionIndex].human || instructions[activeInstructionIndex].raw?.text || "Sigue" : "Sigue") : "Sin instrucciones"}
              </div>
              <div style={{ marginTop: 6, ...styles.subtle }}>
                {instructions && instructions.length > 0 ? `${activeInstructionIndex + 1} / ${instructions.length}` : ""}
              </div>
            </div>
          </div>

          <div style={{ width: 170, textAlign: "right" }}>
            <div style={{ fontSize: 12, color: "#9fb4c9" }}>Radio</div>
            <div style={{ marginTop: 6, fontWeight: 800 }}>{proximityMeters} m</div>
            <div style={{ marginTop: 10 }}>
              <div style={{ fontSize: 12, color: "#9fb4c9" }}>Modo</div>
              <div style={{ marginTop: 6, fontWeight: 800 }}>{mode === "walk" ? "Caminando 🚶" : "Vehículo 🚗"}</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
