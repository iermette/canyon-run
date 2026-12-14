// H6 (reprise M7) — pile d'overlays + retour unifié.
//
// Le jeu a plusieurs surfaces qui se superposent : options (depuis le garage, le
// circuit, la pause ou la course), et plus tard les écrans du hub (records, aide,
// menu global). Avant cette pièce, chaque overlay avait son propre booléen et sa
// propre sortie : « options ouverte depuis la pause » doit savoir revenir
// en pause, et le retour (Échap/B) était câblé écran par écran — d'où des
// cul-de-sac (un overlay qui fermait tout au lieu de rendre la main).
//
// Contrat : `NavStack` est pur (aucun DOM, aucun canvas, aucun import) — il ne
// connaît que des noms d'écrans et des snapshots de focus. La résolution des
// touches reste dans les modules ; la pile décide QUI rend la main.
//
//   push(name, focus)  empile un overlay, en gardant le focus de l'écran couvert
//   pop()              dépile et rend { screen, focus } pour restaurer le curseur
//   depth              1 = rien au-dessus (l'écran de base), 2 = un overlay…
//   isOpen(name)       un overlay nommé est-il quelque part sur la pile ?
//   clear()            vide la pile (changement de manche, retour au titre)

export class NavStack {
  constructor(base = 'base') {
    this.base = base;
    this.items = []; // [{ screen, focus }] — le dernier est le sommet
  }

  get depth() { return this.items.length + 1; }

  // Écran actuellement au-dessus (ou l'écran de base si la pile est vide).
  get screen() { return this.items.length ? this.items[this.items.length - 1].screen : this.base; }

  // `focus` = instantané de l'état à restaurer au pop (curseur de menu, index de
  // ligne…). Optionnel : un écran peut être empilé sans état à rendre.
  push(screen, focus = null) {
    this.items.push({ screen, focus });
    return this.depth;
  }

  // Dépile et rend ce qui vient d'être retiré (null si déjà au niveau de base).
  pop() {
    if (!this.items.length) return null;
    return this.items.pop();
  }

  // Remplace le sommet sans le dépiler (changer d'onglet, d'écrans frères).
  replace(screen, focus = null) {
    if (this.items.length) this.items[this.items.length - 1] = { screen, focus };
    else this.items.push({ screen, focus });
    return this.depth;
  }

  isOpen(name) { return this.items.some((it) => it.screen === name); }

  // Un overlay nommé est-il AU SOMMET (seul un sommet peut recevoir le retour) ?
  isTop(name) { return !!this.items.length && this.items[this.items.length - 1].screen === name; }

  // Vide la pile : changement de manche / retour au titre, où aucun overlay ne
  // doit survivre (un options ouvert en fin de manche ne doit pas réapparaître).
  clear() { this.items.length = 0; return this.depth; }
}

// Retour unifié : quel écran doit rendre la main quand le joueur appuie sur le
// retour (Échap clavier, B manette) ? Fonction pure — la pile décide, l'appelant
// applique. `open` est le nom de l'overlay au sommet (ou null en pile vide).
//
//   pile vide            → 'base'   : l'écran de base gère son propre retour
//   overlay ouvert       → 'overlay' : dépiler et restaurer le focus
//
// Rend toujours l'un des deux — jamais « rien » : un écran sans issue est le
// bug que cette pièce existe pour tuer.
export function backTarget(nav) {
  if (!nav || !nav.items.length) return 'base';
  return 'overlay';
}
