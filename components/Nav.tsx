"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { supabase } from "@/lib/supabase";

const LIENS = [["/", "Biens"], ["/ajouter", "Ajouter"], ["/estimer", "Estimer"]] as const;
export default function Nav() {
  const p = usePathname();
  return (
    <nav className="nav">
      {LIENS.map(([href, label]) => <Link key={href} href={href} className={p === href ? "on" : ""}>{label}</Link>)}
      <button className="ghost" onClick={() => supabase.auth.signOut()}>Déconnexion</button>
    </nav>
  );
}
