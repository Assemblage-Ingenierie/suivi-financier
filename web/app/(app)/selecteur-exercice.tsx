"use client";

import { choisirExercice } from "../actions-session";

export function SelecteurExercice({ exercice, exercices }: { exercice: string; exercices: string[] }) {
  return (
    <form action={choisirExercice}>
      <label className="flex items-center gap-2 text-[13px] text-noir70">
        Exercice
        <select
          name="exercice"
          defaultValue={exercice}
          className="champ font-semibold text-violet"
          onChange={(e) => e.currentTarget.form?.requestSubmit()}
        >
          {exercices.map((x) => (
            <option key={x} value={x}>
              {x}
            </option>
          ))}
        </select>
      </label>
    </form>
  );
}
