"use client";
import { MapContainer, TileLayer, CircleMarker, Circle, Popup } from "react-leaflet";
import type { Comparable } from "@/lib/supabase";

const eur = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: 0 });

export default function CarteComparables({ lat, lon, rayon, ventes, p25, p75 }: {
  lat: number; lon: number; rayon: number | null; ventes: Comparable[]; p25: number; p75: number;
}) {
  const couleur = (p: number) => (p < p25 ? "#2563eb" : p > p75 ? "#dc2626" : "#16a34a");
  return (
    <MapContainer center={[lat, lon]} zoom={rayon && rayon <= 400 ? 16 : 15} style={{ height: 360, width: "100%", borderRadius: 12 }} scrollWheelZoom={false}>
      <TileLayer attribution='&copy; OpenStreetMap' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
      {rayon && <Circle center={[lat, lon]} radius={rayon} pathOptions={{ color: "#64748b", weight: 1, fillOpacity: 0.04 }} />}
      <CircleMarker center={[lat, lon]} radius={9} pathOptions={{ color: "#111827", fillColor: "#facc15", fillOpacity: 1, weight: 2 }}>
        <Popup>Bien estimé</Popup>
      </CircleMarker>
      {ventes.map((v) => (
        <CircleMarker key={v.id_mutation} center={[v.lat, v.lon]} radius={6} pathOptions={{ color: couleur(v.prix_m2), fillOpacity: 0.7, weight: 1 }}>
          <Popup>
            <strong>{eur(v.prix_m2)} €/m²</strong><br />
            {v.adresse}, {v.nom_commune}<br />
            {v.surface_bati} m²{v.nb_pieces ? ` · ${v.nb_pieces} p.` : ""} · {eur(v.valeur_fonciere)} €<br />
            {new Date(v.date_mutation).toLocaleDateString("fr-FR")} · {v.dist} m
          </Popup>
        </CircleMarker>
      ))}
    </MapContainer>
  );
}
