// Libellés et ordre d'affichage des agrégats du compte de résultat (codes de fin_mapping_comptes)
export const AGREGATS: Record<string, string> = {
  chiffre_affaires: "Chiffre d'affaires",
  autres_produits: "Autres produits d'exploitation",
  achats_charges_externes: "Achats et charges externes",
  impots_taxes: "Impôts et taxes",
  salaires: "Salaires et traitements",
  interessement: "Intéressement",
  charges_sociales: "Charges sociales",
  dotations: "Dotations aux amortissements",
  autres_charges: "Autres charges",
  produits_financiers: "Produits financiers",
  charges_financieres: "Charges financières",
  produits_exceptionnels: "Produits exceptionnels",
  charges_exceptionnelles: "Charges exceptionnelles",
  impot_societes: "Impôt sur les sociétés",
};

const ORDRE = Object.keys(AGREGATS);
export const libelleAgregat = (code: string) => AGREGATS[code] ?? code;
export const ordreAgregat = (a: string, b: string) =>
  (ORDRE.indexOf(a) === -1 ? 99 : ORDRE.indexOf(a)) - (ORDRE.indexOf(b) === -1 ? 99 : ORDRE.indexOf(b));
