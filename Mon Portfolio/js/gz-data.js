// ============================================================
//  gz-data.js : lien entre les pages publiques et la base Supabase
//  - lecture des projets et des expériences ajoutés depuis /gz-admin
//  - enregistrement des visites (sans adresse IP, sans cookie)
// ============================================================
window.GZ = (function () {
  // Clé « publishable » : prévue pour être publique. La protection vient
  // des règles d'accès de la base (voir installation/supabase.sql).
  const URL_BASE = "https://oqmpjnmdjtojbbdvgjac.supabase.co";
  const CLE = "sb_publishable_yfhMp1K3qFeyyjmyuAbtAg_iFb5rVoP";

  async function lire(chemin) {
    const res = await fetch(`${URL_BASE}/rest/v1/${chemin}`, {
      headers: { apikey: CLE },
    });
    if (!res.ok) throw new Error(`Lecture impossible : ${res.status}`);
    return res.json();
  }

  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function imageProjet(chemin) {
    return `${URL_BASE}/storage/v1/object/public/projets/${encodeURIComponent(chemin)}`;
  }

  // Adresse du CV envoyé depuis /gz-admin, ou null s'il est suspendu ou absent.
  // Le paramètre « v » évite de recevoir une ancienne version gardée en mémoire.
  async function adresseCv() {
    const nom = "CV_Zachari_Gandekon.pdf";
    const url = `${URL_BASE}/storage/v1/object/public/cv/${nom}?v=${Date.now()}`;
    const res = await fetch(url, { method: "HEAD", cache: "no-store" });
    return res.ok ? `${url}&download=${nom}` : null;
  }

  // ─── Visites ─────────────────────────────────────────────
  function pageActuelle() {
    return (
      location.pathname.replace(/\.html$/, "").replace(/\/index$/, "/") || "/"
    );
  }

  function envoyer(infos) {
    // Les passages de l'administrateur ne sont pas comptés
    if (localStorage.getItem("gz_ne_pas_compter") === "1") return;
    fetch(`${URL_BASE}/rest/v1/rpc/enregistrer_visite`, {
      method: "POST",
      keepalive: true,
      headers: { apikey: CLE, "Content-Type": "application/json" },
      body: JSON.stringify({
        p_page: pageActuelle(),
        p_appareil: matchMedia("(max-width: 768px)").matches
          ? "mobile"
          : "ordinateur",
        ...infos,
      }),
    }).catch(() => {});
  }

  function enregistrerVue() {
    // Une page rechargée n'est pas une nouvelle vue
    const nav = performance.getEntriesByType("navigation")[0];
    if (nav && nav.type === "reload") return;

    let source = null;
    try {
      source = new URL(document.referrer).hostname;
    } catch {}
    const interne = source === location.hostname;
    envoyer({
      p_type: "vue",
      p_entree: !interne,
      p_source: interne ? null : source,
    });
  }

  function nomDuClic(el) {
    if (el.dataset.suivi) return el.dataset.suivi;
    // Même nom dans les statistiques, quelle que soit la langue affichée
    const cle =
      el.dataset.i18n || el.querySelector("[data-i18n]")?.dataset.i18n;
    if (cle && typeof translations !== "undefined" && translations.fr[cle]) {
      return translations.fr[cle].trim();
    }
    const texte = el.textContent.trim().replace(/\s+/g, " ");
    if (texte) return texte;
    if (el.href) return el.hostname.replace(/^www\./, "") || el.href;
    return null;
  }

  document.addEventListener(
    "click",
    (e) => {
      const el = e.target.closest?.("a[href], button");
      if (!el) return;
      const nom = nomDuClic(el);
      if (!nom) return;
      envoyer({
        p_type: "clic",
        p_element: nom,
        p_cible: el.getAttribute("href"),
      });
    },
    true,
  );

  enregistrerVue();

  return { lire, esc, imageProjet, adresseCv };
})();
