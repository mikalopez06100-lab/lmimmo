"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import AuthGate from "@/components/AuthGate";
import Nav from "@/components/Nav";
import { api, type BienListe } from "@/lib/api";

const PASTILLE: Record<string, string> = { vert: "🟢", jaune: "🟡", rouge: "🔴" };
const eur = (n: number | null) => (n == null ? "—" : n.toLocaleString("fr-FR", { maximumFractionDigits: 0 }) + " €");

function Biens() {
  const [biens, setBiens] = useState<BienListe[] | null>(null); const [err, setErr] = useState<string | null>(null);
  const [couleur, setCouleur] = useState(""); const [commune, setCommune] = useState(""); const [source, setSource] = useState("");
  useEffect(() => { api.liste().then((r) => setBiens(r.biens)).catch((e) => setErr(e.message)); }, []);
  const communes = useMemo(() => [...new Set((biens ?? []).map((b) => b.commune).filter(Boolean))].sort() as string[], [biens]);
  const sources = useMemo(() => [...new Set((biens ?? []).map((b) => b.source))].sort(), [biens]);
  const vus = (biens ?? []).filter((b) => (!couleur || b.couleur === couleur) && (!commune || b.commune === commune) && (!source || b.source === source));
  const n = (c: string) => (biens ?? []).filter((b) => b.couleur === c).length;

  return (
    <main className="wrap">
      <Nav />
      <h1>Biens</h1>
      {err && <p className="err">{err}</p>}
      {biens && (
        <>
          <div className="compteurs">
            {(["vert", "jaune", "rouge"] as const).map((c) => (
              <button key={c} className={`pill ${couleur === c ? "on" : ""}`} onClick={() => setCouleur(couleur === c ? "" : c)}>{PASTILLE[c]} {n(c)}</button>
            ))}
            <span className="muted small">{biens.length} au total</span>
          </div>
          <div className="row">
            <select value={commune} onChange={(e) => setCommune(e.target.value)}><option value="">Toutes communes</option>{communes.map((c) => <option key={c}>{c}</option>)}</select>
            <select value={source} onChange={(e) => setSource(e.target.value)}><option value="">Toutes sources</option>{sources.map((s) => <option key={s}>{s}</option>)}</select>
          </div>
          {vus.length === 0 && <p className="muted">Aucun bien. <Link href="/ajouter">Ajouter une annonce</Link>.</p>}
          <ul className="liste">
            {vus.map((b) => (
              <li key={b.id}>
                <Link href={`/bien/${b.id}`} className="card bien">
                  <span className="pastille">{b.couleur ? PASTILLE[b.couleur] : "⚪"}</span>
                  <span className="grow">
                    <strong>{b.titre ?? `${b.type_local ?? "Bien"} ${b.surface ?? "?"} m²`}</strong>
                    <small className="muted">{b.commune ?? "commune ?"} · {eur(b.prix)} · {b.surface ?? "?"} m² · {b.source}{b.statut && b.statut !== "nouveau" ? ` · ${b.statut}` : ""}{b.statut_pipeline === "analyse_echouee" ? " · analyse échouée" : ""}</small>
                  </span>
                  <span className="score">{b.score ?? "—"}</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      {!biens && !err && <p className="muted">Chargement…</p>}
    </main>
  );
}

export default function Page() { return <AuthGate><Biens /></AuthGate>; }
