// M4 (PLAN_MENU) : favoris du garage — ids de voitures marqués d'une étoile.
// Même moule que SettingsStore (src/settings.js) : stockage injectable
// (localStorage dans le navigateur, null en test headless), JSON + try/catch,
// sauvegarde à chaque bascule. Clé versionnée pour pouvoir migrer plus tard.
export const FAVORITES_KEY = 'canyon.favorites.v1';

export class FavoritesStore {
  constructor(storage = null, key = FAVORITES_KEY) {
    this.storage = storage;
    this.key = key;
    this.ids = new Set();
    this._load();
  }

  _load() {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(this.key);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (!Array.isArray(saved)) return;
      for (const id of saved) if (typeof id === 'string' && id) this.ids.add(id);
    } catch { /* JSON corrompu : on repart d'un set vide */ }
  }

  _save() {
    if (!this.storage) return;
    try { this.storage.setItem(this.key, JSON.stringify([...this.ids])); } catch { /* quota / mode privé : les favoris restent en mémoire pour la session */ }
  }

  has(id) { return this.ids.has(id); }

  get size() { return this.ids.size; }

  // Vide l'ensemble (persistance mise à jour) — utilisé par les tests et
  // par tout reset futur.
  clear() {
    if (this.ids.size === 0) return;
    this.ids.clear();
    this._save();
  }

  // Bascule un id ; retourne l'état après bascule (true = maintenant favori).
  // Un id vide ou non-string est un no-op (retourne false).
  toggle(id) {
    if (typeof id !== 'string' || !id) return false;
    if (this.ids.has(id)) this.ids.delete(id);
    else this.ids.add(id);
    this._save();
    return this.ids.has(id);
  }
}
