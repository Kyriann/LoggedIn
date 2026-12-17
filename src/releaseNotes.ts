// Notes de version dans la langue de l'interface.
//
// Chaque section du CHANGELOG (reprise telle quelle dans la fenêtre de mise à jour)
// liste d'abord les lignes en français, puis les mêmes en anglais. On repère la
// limite entre les deux blocs et on ne garde que celui de la langue choisie.

export type NotesLang = "fr" | "en";

const FR_WORDS = new Set(
  ("le la les un une des du de au aux et ou est sont ne pas plus dans sur pour par avec sans "
    + "qui que se sa son ses leur leurs ce cette ces il elle on vos votre nous vous à où "
    + "fenêtre bureau distance connexion connexions arbre fiche droite onglet onglets "
    + "réglages paramètres mise mises jour sécurité clic souris touches corrigé")
    .split(" "),
);
const EN_WORDS = new Set(
  ("the a an and or is are no not more in on for by with without who that its their this "
    + "these it they your you we of to from now when while can window remote desktop "
    + "connection connections tree panel right tab tabs settings update updates security "
    + "click mouse keys fixed")
    .split(" "),
);

/** Score positif : plutôt français ; négatif : plutôt anglais. */
function languageScore(line: string): number {
  let score = 0;
  // Lettres accentuées et guillemets typiquement français.
  score += (line.match(/[éèêàâçùûôîœ«»]/gi) ?? []).length;
  for (const word of line.toLowerCase().split(/[^a-zà-ÿœ']+/)) {
    const w = word.replace(/^[ldjnsqc]'/, "");
    if (word !== w) score += 1; // l', d', n'… (élision française)
    if (FR_WORDS.has(w)) score += 1;
    if (EN_WORDS.has(w)) score -= 1;
  }
  return score;
}

/**
 * Garde seulement les notes dans la langue demandée. Si le texte n'a pas
 * deux blocs reconnaissables (une seule langue, format inattendu), il est
 * renvoyé tel quel pour ne jamais rien cacher.
 */
export function notesForLanguage(notes: string | undefined, lang: NotesLang): string | undefined {
  if (!notes) return notes;
  const lines = notes.split(/\r?\n/).filter((l) => l.trim() !== "");
  if (lines.length < 2) return notes.trim();
  const scores = lines.map(languageScore);
  // Limite k : lignes [0, k) en français, [k, n) en anglais. On choisit celle
  // qui colle le mieux aux scores de chaque ligne.
  let best = 0;
  let bestValue = -Infinity;
  for (let k = 1; k < lines.length; k++) {
    const value = scores.slice(0, k).reduce((a, b) => a + b, 0) - scores.slice(k).reduce((a, b) => a + b, 0);
    if (value > bestValue) { bestValue = value; best = k; }
  }
  const fr = lines.slice(0, best);
  const en = lines.slice(best);
  // Les deux blocs doivent vraiment être dans des langues différentes.
  const frSum = fr.reduce((a, l) => a + languageScore(l), 0);
  const enSum = en.reduce((a, l) => a + languageScore(l), 0);
  if (frSum <= 0 || enSum >= 0) return notes.trim();
  return (lang === "fr" ? fr : en).join("\n");
}
