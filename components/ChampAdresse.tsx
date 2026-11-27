"use client";
import { useEffect, useRef, useState } from "react";
import { chercherAdresse, type Adresse } from "@/lib/ban";

export default function ChampAdresse({ value, onChange, label = "Adresse", placeholder = "65 bd Gambetta, Nice" }: {
  value: Adresse | null; onChange: (a: Adresse | null) => void; label?: string; placeholder?: string;
}) {
  const [q, setQ] = useState(value?.label ?? ""); const [sugg, setSugg] = useState<Adresse[]>([]);
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (value && q === value.label) return;
    if (t.current) clearTimeout(t.current);
    t.current = setTimeout(() => chercherAdresse(q).then(setSugg).catch(() => setSugg([])), 250);
  }, [q, value]);
  return (
    <label className="rel">{label}
      <input value={q} onChange={(e) => { setQ(e.target.value); onChange(null); }} placeholder={placeholder} autoComplete="off" />
      {sugg.length > 0 && !value && (
        <ul className="sugg">
          {sugg.map((s) => <li key={s.label} onClick={() => { onChange(s); setQ(s.label); setSugg([]); }}>{s.label}</li>)}
        </ul>
      )}
    </label>
  );
}
