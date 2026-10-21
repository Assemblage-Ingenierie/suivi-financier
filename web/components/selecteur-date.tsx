"use client";

import { useEffect, useRef, useState } from "react";
import { DayPicker } from "react-day-picker";
import { fr } from "react-day-picker/locale";
import "react-day-picker/style.css";

// Sélecteur de date : un bouton qui ouvre un panneau (calendrier en français et raccourcis).
// Le panneau utilise l'API « popover » du navigateur : il s'affiche au premier plan, sans être
// coupé par le tableau qui défile, et se ferme avec Échap ou un clic à côté.
// Doc : https://daypicker.dev
const longue = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric" });
const courte = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });

// AAAA-MM-JJ <-> date locale (minuit), sans décalage de fuseau
const versDate = (iso: string) => {
  const [a, m, j] = iso.split("-").map(Number);
  return new Date(a, m - 1, j);
};
const versIso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const finDeMois = (a: number, m: number) => new Date(a, m + 1, 0);

function raccourcis(aujourdhui: Date) {
  const a = aujourdhui.getFullYear();
  const m = aujourdhui.getMonth();
  const finTrimestre = finDeMois(a, Math.floor(m / 3) * 3 + 2);
  const finExercice = new Date(m >= 6 ? a + 1 : a, 5, 30);
  return [
    { libelle: "Fin du mois", date: finDeMois(a, m) },
    { libelle: "Fin du trimestre", date: finTrimestre },
    { libelle: "Dans 3 mois", date: finDeMois(a, m + 3) },
    { libelle: "Dans 6 mois", date: finDeMois(a, m + 6) },
    { libelle: "Fin de l'exercice", date: finExercice },
    { libelle: "Dans 1 an", date: finDeMois(a + 1, m) },
  ];
}

export function SelecteurDate({ valeur, onChoisir, aRemplir = false, enCours = false, libelle }: {
  valeur: string | null; onChoisir: (iso: string) => void; aRemplir?: boolean; enCours?: boolean; libelle: string;
}) {
  const bouton = useRef<HTMLButtonElement>(null);
  const panneau = useRef<HTMLDivElement>(null);
  const etaitOuvert = useRef(false);
  const [ouvert, setOuvert] = useState(false);
  const [mois, setMois] = useState<Date>(() => (valeur ? versDate(valeur) : new Date()));
  const selection = valeur ? versDate(valeur) : undefined;

  // Place le panneau sous le bouton (ou au-dessus s'il n'y a pas la place), dans la fenêtre
  function positionner() {
    const b = bouton.current?.getBoundingClientRect();
    const p = panneau.current;
    if (!b || !p) return;
    const h = p.offsetHeight;
    const w = p.offsetWidth;
    // Dimensions visibles, hors barres de défilement
    const largeur = document.documentElement.clientWidth;
    const hauteur = document.documentElement.clientHeight;
    let haut: number;
    if (b.bottom + 6 + h <= hauteur) haut = b.bottom + 6; // sous le bouton
    else if (b.top - 6 - h >= 0) haut = b.top - 6 - h; // au-dessus
    else haut = Math.max(8, hauteur - h - 8); // ni l'un ni l'autre : calé dans la fenêtre
    p.style.top = `${haut}px`;
    p.style.left = `${Math.max(8, Math.min(b.left, largeur - w - 8))}px`;
  }

  useEffect(() => {
    const p = panneau.current;
    if (!p) return;
    const surBascule = (e: Event) => setOuvert((e as ToggleEvent).newState === "open");
    p.addEventListener("toggle", surBascule);
    return () => p.removeEventListener("toggle", surBascule);
  }, []);

  // Fermeture si la page défile ou change de taille (le panneau ne suivrait plus le bouton)
  useEffect(() => {
    if (!ouvert) return;
    const fermer = (e: Event) => {
      if (e.target instanceof Node && panneau.current?.contains(e.target)) return;
      panneau.current?.hidePopover();
    };
    window.addEventListener("scroll", fermer, true);
    window.addEventListener("resize", fermer);
    return () => {
      window.removeEventListener("scroll", fermer, true);
      window.removeEventListener("resize", fermer);
    };
  }, [ouvert]);

  function ouvrir() {
    // Un clic sur le bouton alors que le panneau est ouvert le ferme (fermeture « clic à côté »)
    if (etaitOuvert.current) return;
    setMois(selection ?? new Date());
    panneau.current?.showPopover();
    positionner();
  }

  function choisir(d: Date | undefined) {
    if (!d) return;
    panneau.current?.hidePopover();
    if (versIso(d) !== valeur) onChoisir(versIso(d));
  }

  return (
    <>
      <button
        ref={bouton}
        type="button"
        aria-label={libelle}
        aria-haspopup="dialog"
        aria-expanded={ouvert}
        disabled={enCours}
        onPointerDown={() => (etaitOuvert.current = Boolean(panneau.current?.matches(":popover-open")))}
        onKeyDown={() => (etaitOuvert.current = false)}
        onClick={ouvrir}
        className={`champ inline-flex min-w-[150px] items-center gap-2 text-left hover:border-violet ${
          aRemplir && !valeur ? "champ-a-remplir" : ""
        } ${ouvert ? "border-violet" : ""}`}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="shrink-0 text-noir70" aria-hidden="true">
          <rect x="3" y="5" width="18" height="16" rx="2" />
          <path d="M3 10h18M8 3v4M16 3v4" />
        </svg>
        <span className={valeur ? "text-black" : "text-noir70"}>
          {enCours ? "Enregistrement…" : selection ? longue.format(selection) : "Choisir une date"}
        </span>
      </button>

      <div ref={panneau} popover="auto" role="dialog" aria-label={libelle} className="calendrier">
        <div className="flex flex-col sm:flex-row">
          <div className="flex flex-row flex-wrap gap-1 border-b border-gris p-3 sm:w-[170px] sm:flex-col sm:flex-nowrap sm:border-r sm:border-b-0">
            <div className="mb-1 hidden text-[11px] font-semibold tracking-wide text-noir70 uppercase sm:block">Raccourcis</div>
            {raccourcis(new Date()).map((r) => (
              <button
                key={r.libelle}
                type="button"
                onClick={() => choisir(r.date)}
                className="flex flex-col rounded px-2 py-1.5 text-left hover:bg-gris-clair focus-visible:bg-gris-clair focus-visible:outline-none"
              >
                <span className="text-[13px] text-violet">{r.libelle}</span>
                <span className="text-[11px] text-noir70">{courte.format(r.date)}</span>
              </button>
            ))}
          </div>
          <div className="p-3">
            <DayPicker
              mode="single"
              locale={fr}
              weekStartsOn={1}
              captionLayout="dropdown"
              startMonth={new Date(2022, 0)}
              endMonth={new Date(2036, 11)}
              month={mois}
              onMonthChange={setMois}
              selected={selection}
              onSelect={choisir}
              showOutsideDays
              fixedWeeks
            />
            <div className="mt-2 flex items-center justify-between border-t border-gris pt-2 text-[12px] text-noir70">
              <span>{selection ? `Actuelle : ${courte.format(selection)}` : "Aucune date dans Airtable"}</span>
              <button type="button" className="lien font-normal" onClick={() => setMois(new Date())}>
                Aujourd&apos;hui
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
